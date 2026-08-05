import { ApiProperty } from "@nestjs/swagger";
import { IsNumber, IsOptional, IsString, IsUUID, Min, MinLength } from "class-validator";

/**
 * Conversão real Lead→Opportunity (doc 05 §10, Roteiro C — hoje disparada de dentro de
 * Comunicações via `ConvertLeadDialog.tsx`, não da tela de Leads). `companyId` é obrigatório
 * aqui: a resolução de empresa ambígua (`Lead.ambiguousMatches`) é decisão humana no
 * frontend antes de chamar este endpoint, não fabricada no backend (doc 00 §5 regra 7 por
 * analogia — não inventar heurística de match sem caso de uso real para validar contra).
 */
export class ConvertLeadDto {
  @ApiProperty()
  @IsUUID()
  companyId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  opportunityName!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  value?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;
}
