import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { Transform } from 'class-transformer';

// Alfabeto sem caracteres ambíguos (sem 0/O, 1/I/L) para facilitar a digitação no celular.
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
// Token de retomada: 16 bytes aleatórios em hex (ver randomBytes em pairing.service.ts).
export const RESUME_TOKEN_LENGTH = 32;

export class JoinRoomDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Length(CODE_LENGTH, CODE_LENGTH)
  @Matches(new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`))
  code!: string;

  // Só é exigido pra retomar uma sessão após queda de conexão — sem ele, um
  // controller novo entrando com o mesmo código de 6 caracteres não consegue
  // assumir uma sala que já tem controller ativo/em janela de retomada.
  @IsOptional()
  @IsString()
  @Length(RESUME_TOKEN_LENGTH, RESUME_TOKEN_LENGTH)
  @Matches(/^[a-f0-9]+$/)
  resumeToken?: string;
}
