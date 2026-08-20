import { ApiProperty } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";

/**
 * Fase 4 do doc 19 — entrada da análise de CNPJ. Aceita formatado ou cru; quem valida o
 * dígito verificador de verdade é `CnpjEnrichmentService.lookup`, que é a única fonte de
 * verdade e responde 400 com a razão exata.
 */
export class AnalyzeCnpjDto {
  @ApiProperty({ example: "02.914.460/0001-50" })
  @IsString()
  @MinLength(14)
  cnpj!: string;
}
