import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

/**
 * Fase 3 (doc 14 §2, escopo 5) — uma faixa de alçada. A validação de *conjunto* (escada
 * contígua, sem vão nem sobreposição, capacidade real por faixa, exatamente uma faixa
 * automática) mora em `ApprovalTiersService.replace()`, porque depende de olhar todas as faixas
 * juntas — `class-validator` valida cada objeto isoladamente.
 */
export class ApprovalTierInputDto {
  @IsNumber()
  @Min(0)
  @Max(100)
  minPercent!: number;

  @IsNumber()
  @Min(0)
  @Max(100)
  maxPercent!: number;

  @IsBoolean()
  autoApprove!: boolean;

  /** Chave do `CAPABILITY_CATALOG`. Obrigatória quando `autoApprove` é false. */
  @IsString()
  @IsOptional()
  requiredCapability?: string | null;

  /** Prazo em horas. `null`/ausente = faixa sem prazo (não escalona por tempo). */
  @IsInt()
  @Min(1)
  @IsOptional()
  deadlineHours?: number | null;
}

export class ReplaceApprovalTiersDto {
  /**
   * A escada inteira, em ordem crescente de percentual. O `level` não vem do cliente: é
   * derivado da posição no array, para não existir a possibilidade de níveis duplicados ou com
   * buraco.
   */
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ApprovalTierInputDto)
  tiers!: ApprovalTierInputDto[];
}
