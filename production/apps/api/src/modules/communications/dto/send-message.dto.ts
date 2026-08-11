import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";

export const MESSAGE_KINDS = ["text", "note"] as const;

/**
 * Fase 12 ampliada (09/08/2026): `subject`/`to`/`cc`/`bcc`/`bodyHtml` só têm efeito real para
 * `channel: 'email'` (o serviço ignora estes campos no ramo WhatsApp — nenhuma mudança de
 * comportamento lá). Todos opcionais para não quebrar nenhum chamador existente: sem
 * `subject`, o serviço calcula um prefill real `Re: <assunto da thread>` a partir do dado
 * agora persistido (`communications.subject`); sem `to`, usa `communication.contactEmail`
 * (mesmo comportamento de hoje).
 */
export class SendMessageDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  body!: string;

  @ApiProperty({ enum: MESSAGE_KINDS })
  @IsIn(MESSAGE_KINDS)
  kind!: (typeof MESSAGE_KINDS)[number];

  @ApiPropertyOptional({
    description:
      "Corpo em HTML (rich text) — só usado quando channel === 'email'; sanitizado no servidor antes de enviar/persistir.",
  })
  @IsOptional()
  @IsString()
  bodyHtml?: string;

  @ApiPropertyOptional({
    description:
      "Assunto real do e-mail — sem isto, o serviço calcula 'Re: <assunto da thread>' automaticamente.",
  })
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      "Destinatários adicionais (channel === 'email'). Sem isto, usa o contato da thread.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @IsEmail({}, { each: true })
  to?: string[];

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
}
