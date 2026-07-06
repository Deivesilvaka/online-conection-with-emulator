import { Logger, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PairingService } from './pairing.service';
import { JoinRoomDto } from './dto/join-room.dto';
import { HostCreateDto } from './dto/host-create.dto';
import { InputEventDto } from './dto/input-event.dto';
import { SlidingWindowRateLimiter } from '../common/rate-limiter';

const JOIN_ATTEMPTS_MAX = 5;
const JOIN_ATTEMPTS_WINDOW_MS = 30 * 1000;
const INPUT_EVENTS_MAX_PER_SECOND = 60;
// Janela de carência: uma queda de WebSocket (tela do celular apagou, Wi-Fi
// oscilou, app foi pra segundo plano) não destrói a sala imediatamente — dá
// tempo da mesma ponta reconectar e retomar de onde parou.
const RECONNECT_GRACE_MS = 20 * 1000;

@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    // Nunca vaza detalhes de validação (nem stack trace) para o cliente.
    exceptionFactory: () => new WsException('payload inválido'),
  }),
)
@WebSocketGateway({
  cors: {
    origin: process.env.CORS_ORIGIN?.split(',').map((o) => o.trim()).filter(Boolean) ?? false,
  },
})
export class PairingGateway implements OnGatewayDisconnect {
  @WebSocketServer()
  private readonly server!: Server;

  private readonly logger = new Logger(PairingGateway.name);
  private readonly joinLimiter = new SlidingWindowRateLimiter(JOIN_ATTEMPTS_MAX, JOIN_ATTEMPTS_WINDOW_MS);
  private readonly inputLimiter = new SlidingWindowRateLimiter(INPUT_EVENTS_MAX_PER_SECOND, 1000);
  private readonly hostGraceTimers = new Map<string, NodeJS.Timeout>();
  private readonly controllerGraceTimers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly pairingService: PairingService) {}

  @SubscribeMessage('host:create')
  handleHostCreate(@ConnectedSocket() client: Socket, @MessageBody() dto: HostCreateDto): void {
    let room = dto?.resumeCode
      ? this.pairingService.resumeHost(dto.resumeCode, client.id, dto.resumeToken)
      : null;

    if (room) {
      this.clearGraceTimer(this.hostGraceTimers, room.code);
    } else {
      room = this.pairingService.createRoom(client.id);
    }

    client.join(room.code);
    client.emit('host:created', {
      code: room.code,
      expiresAt: room.expiresAt,
      resumeToken: room.hostResumeToken,
      controllerConnected: !!room.controllerSocketId,
    });
  }

  @SubscribeMessage('controller:join')
  handleControllerJoin(@ConnectedSocket() client: Socket, @MessageBody() dto: JoinRoomDto): void {
    const ip = this.resolveClientIp(client);
    if (!this.joinLimiter.consume(ip)) {
      client.emit('controller:join_error', { reason: 'rate_limited' });
      return;
    }

    const room = this.pairingService.joinOrResumeController(dto.code, client.id, dto.resumeToken);
    if (!room) {
      // Mensagem genérica de propósito: não diferenciar os motivos de rejeição
      // reduz a utilidade do endpoint como oráculo para brute-force de código.
      client.emit('controller:join_error', { reason: 'invalid_code' });
      return;
    }

    this.clearGraceTimer(this.controllerGraceTimers, room.code);

    client.join(room.code);
    client.emit('controller:joined', { code: room.code, resumeToken: room.controllerResumeToken });
    this.server.to(room.hostSocketId).emit('host:controller_connected');
  }

  @SubscribeMessage('input:event')
  handleInputEvent(@ConnectedSocket() client: Socket, @MessageBody() dto: InputEventDto): void {
    if (!this.inputLimiter.consume(client.id)) return;

    const room = this.pairingService.getRoomBySocket(client.id);
    if (!room || room.status !== 'paired' || room.controllerSocketId !== client.id) {
      // Socket não pertence a nenhuma sala pareada como controller: ignora silenciosamente.
      return;
    }

    this.server.to(room.hostSocketId).emit('input:event', { button: dto.button, action: dto.action });
  }

  handleDisconnect(client: Socket): void {
    this.inputLimiter.release(client.id);

    const hostRoom = this.pairingService.markHostDisconnected(client.id);
    if (hostRoom) {
      this.scheduleGrace(this.hostGraceTimers, hostRoom.code, () => {
        const room = this.pairingService.finalizeHostGone(hostRoom.code);
        if (room?.controllerSocketId) {
          this.server.to(room.controllerSocketId).emit('host:disconnected');
        }
      });
      return;
    }

    const controllerRoom = this.pairingService.markControllerDisconnected(client.id);
    if (controllerRoom) {
      this.scheduleGrace(this.controllerGraceTimers, controllerRoom.code, () => {
        const room = this.pairingService.finalizeControllerGone(controllerRoom.code);
        if (room) {
          this.server.to(room.hostSocketId).emit('controller:disconnected');
        }
      });
    }
  }

  private scheduleGrace(bucket: Map<string, NodeJS.Timeout>, code: string, onExpire: () => void): void {
    this.clearGraceTimer(bucket, code);
    const timer = setTimeout(() => {
      bucket.delete(code);
      onExpire();
    }, RECONNECT_GRACE_MS);
    timer.unref();
    bucket.set(code, timer);
  }

  private clearGraceTimer(bucket: Map<string, NodeJS.Timeout>, code: string): void {
    const timer = bucket.get(code);
    if (timer) {
      clearTimeout(timer);
      bucket.delete(code);
    }
  }

  private resolveClientIp(client: Socket): string {
    if (process.env.TRUST_PROXY === 'true') {
      const forwarded = client.handshake.headers['x-forwarded-for'];
      if (typeof forwarded === 'string' && forwarded.length > 0) {
        return forwarded.split(',')[0].trim();
      }
    }
    return client.handshake.address;
  }
}
