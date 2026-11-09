import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from "class-validator";

/**
 * U-CRMA-26 (QA F2, 08/11/2026, CMCRM-030): `POST /communications` — abre uma thread NOVA
 * (contato que ainda não tem nenhuma conversa) e envia a primeira mensagem real por e-mail,
 * pela conexão pessoal de quem está enviando (`CustomEmailIntegrationService
 * .resolveSendableConnection`, mesma regra do `POST /communications/:id/messages` já
 * existente). O primeiro endereço de `to` se torna `communications.contact_email`/
 * `contactName` da thread — os demais (e todo `cc`/`bcc`) só viajam na mensagem.
 */
export class CreateCommunicationDto {
  @ApiProperty({
    type: [String],
    description:
      "Destinatário(s) do primeiro e-mail — o primeiro se torna o contato da comunicação nova.",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(25)
  @IsEmail({}, { each: true })
  to!: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @IsEmail({}, { each: true })
  cc?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @IsEmail({}, { each: true })
  bcc?: string[];

  @ApiPropertyOptional({
    description: "Nome de exibição do novo contato (destinatário principal).",
  })
  @IsOptional()
  @IsString()
  contactName?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  subject!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  body!: string;

  @ApiPropertyOptional({
    description: "Corpo em HTML (rich text) — sanitizado no servidor antes de enviar/persistir.",
  })
  @IsOptional()
  @IsString()
  bodyHtml?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  opportunityId?: string;
}
