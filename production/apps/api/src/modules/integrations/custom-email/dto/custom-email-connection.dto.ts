import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";

/**
 * O servidor de envio (SMTP) da organização. A senha é cifrada em repouso e nunca volta ao
 * navegador; na troca pode faltar só quando servidor, porta, TLS e usuário não mudam.
 */
export class OrganizationSmtpDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  smtpHost!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort!: number;

  @IsBoolean()
  smtpUseTls!: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(320)
  username!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  password?: string;
}
