import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";

export class LoteDto {
  @IsInt() @Min(1) item!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e15) value!: number;
}

export class LinkOpportunityDto {
  @IsUUID()
  opportunityId!: string;
}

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

  /** Lead de licitação: o valor comercial de cada lote disputado. Substitui `value`. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => LoteDto)
  lots?: LoteDto[];
}
