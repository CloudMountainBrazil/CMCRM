import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";

/**
 * Recusa de pedido de titular. Existe como CLASSE porque o `ValidationPipe` global
 * (`whitelist` + `forbidNonWhitelisted`) só valida classes — um tipo estrutural inline deixava
 * `notes` entrar sem limite numa coluna `text` auditada por trigger (achado da revisão de
 * segurança da Fase 1).
 */
export class RejectDataSubjectRequestDto {
  @ApiProperty({ required: false, description: "Motivo da recusa, registrado no pedido." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
