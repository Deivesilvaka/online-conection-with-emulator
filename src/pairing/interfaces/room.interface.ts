export const BUTTONS = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'A', 'B', 'L', 'R', 'START', 'SELECT'] as const;
export type ButtonName = (typeof BUTTONS)[number];

export type RoomStatus = 'waiting' | 'paired';

export interface Room {
  code: string;
  hostSocketId: string;
  controllerSocketId: string | null;
  status: RoomStatus;
  createdAt: number;
  expiresAt: number;
  /** Timestamp de quando o host caiu, ou null se está conectado. Permite retomar dentro da janela de carência. */
  hostDisconnectedAt: number | null;
  /** Idem, para o controller. */
  controllerDisconnectedAt: number | null;
  /** Segredo emitido só pro host original; exigido pra retomar a sala após queda (evita que quem só sabe o código de 6 caracteres sequestre a sessão durante a janela de carência). */
  hostResumeToken: string;
  /** Idem, para o controller. */
  controllerResumeToken: string | null;
}
