import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { Transform } from 'class-transformer';
import { CODE_ALPHABET, CODE_LENGTH, RESUME_TOKEN_LENGTH } from './join-room.dto';

export class HostCreateDto {
  // Ambos opcionais: omitidos = sempre cria uma sala nova. Presentes = tenta
  // retomar a sala anterior antes de cair pro fluxo de criação.
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Length(CODE_LENGTH, CODE_LENGTH)
  @Matches(new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`))
  resumeCode?: string;

  @IsOptional()
  @IsString()
  @Length(RESUME_TOKEN_LENGTH, RESUME_TOKEN_LENGTH)
  @Matches(/^[a-f0-9]+$/)
  resumeToken?: string;
}
