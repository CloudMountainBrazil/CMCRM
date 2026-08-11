import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString } from "class-validator";

/**
 * Modelo de assinatura de e-mail padrão da organização (`PATCH /organizations/me/
 * email-signature-template`, só `org_admin`) — HTML com placeholders
 * `{{nome}}`/`{{cargo}}`/`{{telefone}}`/`{{email}}`/`{{empresa}}`, substituídos no FRONTEND
 * ao montar o compose (nunca no servidor — a substituição não é responsabilidade deste
 * endpoint). Sanitizado no servidor antes de persistir (`sanitizeOutboundEmailHtml`).
 */
export class UpdateEmailSignatureTemplateDto {
  @ApiPropertyOptional({ description: "HTML do modelo de assinatura." })
  @IsOptional()
  @IsString()
  emailSignatureTemplate?: string;
}
