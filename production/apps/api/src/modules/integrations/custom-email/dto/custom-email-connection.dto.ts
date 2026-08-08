import { IsBoolean, IsInt, IsNotEmpty, IsString, Max, Min } from "class-validator";

/**
 * Fase 12 (doc 12): conexão de e-mail via IMAP/SMTP configurado manualmente — sem OAuth, o
 * usuário informa host/porta/usuário/senha diretamente. `password` nunca é devolvida ao
 * frontend depois de salva (cifrada em repouso via `shared/token-crypto.ts`, mesmo mecanismo
 * dos tokens OAuth de Google/Microsoft).
 */
export class CustomEmailConnectionDto {
  @IsString()
  @IsNotEmpty()
  imapHost!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  imapPort!: number;

  @IsBoolean()
  imapUseTls!: boolean;

  @IsString()
  @IsNotEmpty()
  smtpHost!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort!: number;

  @IsBoolean()
  smtpUseTls!: boolean;

  @IsString()
  @IsNotEmpty()
  username!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}
