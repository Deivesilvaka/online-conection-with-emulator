import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomBytes, randomInt } from 'crypto';
import { Room } from './interfaces/room.interface';
import { CODE_ALPHABET, CODE_LENGTH } from './dto/join-room.dto';

// Janela para o controle se parear depois que o código é exibido no host.
const PAIRING_WINDOW_MS = 5 * 60 * 1000;
// Rede de segurança contra salas pareadas "órfãs" (ex.: processo não recebeu o evento de disconnect).
const PAIRED_ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const REAP_INTERVAL_MS = 30 * 1000;

@Injectable()
export class PairingService implements OnModuleDestroy {
  private readonly logger = new Logger(PairingService.name);
  private readonly roomsByCode = new Map<string, Room>();
  private readonly codeBySocketId = new Map<string, string>();
  private readonly reapTimer: NodeJS.Timeout;

  constructor() {
    this.reapTimer = setInterval(() => this.reapExpired(), REAP_INTERVAL_MS);
    this.reapTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.reapTimer);
  }

  createRoom(hostSocketId: string): Room {
    // Reset explícito (ex.: botão "gerar novo código"): destrói qualquer sala
    // anterior deste mesmo socket em vez de deixá-la pra reaproveitamento.
    this.destroyRoomBySocket(hostSocketId);

    let code: string;
    do {
      code = this.generateCode();
    } while (this.roomsByCode.has(code));

    const now = Date.now();
    const room: Room = {
      code,
      hostSocketId,
      controllerSocketId: null,
      status: 'waiting',
      createdAt: now,
      expiresAt: now + PAIRING_WINDOW_MS,
      hostDisconnectedAt: null,
      controllerDisconnectedAt: null,
      hostResumeToken: this.generateToken(),
      controllerResumeToken: null,
    };

    this.roomsByCode.set(code, room);
    this.codeBySocketId.set(hostSocketId, code);
    return room;
  }

  getRoomBySocket(socketId: string): Room | undefined {
    const code = this.codeBySocketId.get(socketId);
    return code ? this.roomsByCode.get(code) : undefined;
  }

  /**
   * Faz o pareamento inicial (sala "waiting") OU retoma uma sala que está na
   * janela de carência pós-queda (exige o mesmo resumeToken emitido no
   * pareamento original). Retorna null pra qualquer outro caso — código
   * inexistente, expirado, ou já com um controller ativo — sem diferenciar o
   * motivo pro chamador (reduz a utilidade como oráculo de brute-force).
   */
  joinOrResumeController(code: string, socketId: string, resumeToken?: string): Room | null {
    const room = this.roomsByCode.get(code);
    if (!room || Date.now() > room.expiresAt) return null;

    if (room.status === 'waiting') {
      room.status = 'paired';
      room.controllerSocketId = socketId;
      room.controllerDisconnectedAt = null;
      room.controllerResumeToken = this.generateToken();
      room.expiresAt = Date.now() + PAIRED_ROOM_TTL_MS;
      this.codeBySocketId.set(socketId, code);
      return room;
    }

    const resumable = room.controllerDisconnectedAt !== null;
    const tokenMatches = !!resumeToken && resumeToken === room.controllerResumeToken;
    if (resumable && tokenMatches) {
      room.controllerSocketId = socketId;
      room.controllerDisconnectedAt = null;
      this.codeBySocketId.set(socketId, code);
      return room;
    }

    return null;
  }

  /** Mesma ideia de joinOrResumeController, mas pro lado do host. */
  resumeHost(code: string, socketId: string, resumeToken: string | undefined): Room | null {
    const room = this.roomsByCode.get(code);
    if (!room || Date.now() > room.expiresAt) return null;
    if (room.hostDisconnectedAt === null) return null;
    if (!resumeToken || resumeToken !== room.hostResumeToken) return null;

    room.hostSocketId = socketId;
    room.hostDisconnectedAt = null;
    this.codeBySocketId.set(socketId, code);
    return room;
  }

  /** Marca o host como desconectado (início da janela de carência) sem destruir a sala. */
  markHostDisconnected(socketId: string): Room | null {
    const code = this.codeBySocketId.get(socketId);
    if (!code) return null;
    const room = this.roomsByCode.get(code);
    if (!room || room.hostSocketId !== socketId) return null;

    room.hostDisconnectedAt = Date.now();
    this.codeBySocketId.delete(socketId);
    return room;
  }

  /** Idem, para o controller. */
  markControllerDisconnected(socketId: string): Room | null {
    const code = this.codeBySocketId.get(socketId);
    if (!code) return null;
    const room = this.roomsByCode.get(code);
    if (!room || room.controllerSocketId !== socketId) return null;

    room.controllerDisconnectedAt = Date.now();
    this.codeBySocketId.delete(socketId);
    return room;
  }

  /** Chamado quando a janela de carência do host expira. Só destrói se ninguém retomou nesse meio-tempo. */
  finalizeHostGone(code: string): Room | null {
    const room = this.roomsByCode.get(code);
    if (!room || room.hostDisconnectedAt === null) return null;

    if (room.controllerSocketId) this.codeBySocketId.delete(room.controllerSocketId);
    this.roomsByCode.delete(code);
    return room;
  }

  /** Idem, para o controller. */
  finalizeControllerGone(code: string): Room | null {
    const room = this.roomsByCode.get(code);
    if (!room || room.controllerDisconnectedAt === null) return null;

    this.codeBySocketId.delete(room.hostSocketId);
    this.roomsByCode.delete(code);
    return room;
  }

  /** Remove a sala associada a este socket (seja ele host ou controller) e retorna a sala removida, se houver. */
  destroyRoomBySocket(socketId: string): Room | undefined {
    const code = this.codeBySocketId.get(socketId);
    if (!code) return undefined;

    const room = this.roomsByCode.get(code);
    this.codeBySocketId.delete(socketId);

    if (room) {
      const otherSocketId = room.hostSocketId === socketId ? room.controllerSocketId : room.hostSocketId;
      if (otherSocketId) this.codeBySocketId.delete(otherSocketId);
      this.roomsByCode.delete(code);
    }

    return room;
  }

  private reapExpired(): void {
    const now = Date.now();
    let removed = 0;

    for (const [code, room] of this.roomsByCode) {
      if (now > room.expiresAt) {
        this.codeBySocketId.delete(room.hostSocketId);
        if (room.controllerSocketId) this.codeBySocketId.delete(room.controllerSocketId);
        this.roomsByCode.delete(code);
        removed += 1;
      }
    }

    if (removed > 0) {
      this.logger.debug(`${removed} sala(s) expirada(s) removida(s)`);
    }
  }

  private generateCode(): string {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    }
    return code;
  }

  private generateToken(): string {
    return randomBytes(16).toString('hex');
  }
}
