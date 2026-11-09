import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsOptional } from "class-validator";

/**
 * D-ARQUIVAR (decisão do dono, 09/11/2026) — `documents` não tinha nenhum `PATCH` até esta
 * mudança; este DTO existe só para o campo `archived`, sem rota `DELETE` (mesmo padrão das
 * outras 8 tabelas). `true` arquiva; `false` desarquiva (só org_admin, `DocumentsService.update`).
 */
export class UpdateDocumentDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
