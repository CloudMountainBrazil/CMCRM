import { ApiProperty } from "@nestjs/swagger";
import type { DealType } from "db";
import { DEAL_TYPES } from "../../pipelines/dto/deal-types.js";
import { OPPORTUNITY_ORIGINS, type OpportunityOrigin } from "./opportunity-origins.js";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class CreateOpportunityDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  name!: string;

  @ApiProperty()
  @IsUUID()
  companyId!: string;

  /**
   * Doc 14 Fase 5 escopo 2 (D19): é o tipo que escolhe o pipeline. Omitido = `nova_venda`,
   * o comportamento de antes da migration 0052.
   */
  @ApiProperty({ required: false, enum: DEAL_TYPES, default: "nova_venda" })
  @IsOptional()
  @IsIn(DEAL_TYPES)
  dealType?: DealType;

  @ApiProperty({
    required: false,
    description:
      "Sobrepõe o roteamento por tipo. Recusado se o pipeline declarar outro tipo de negócio.",
  })
  @IsOptional()
  @IsUUID()
  pipelineId?: string;

  @ApiProperty({
    required: false,
    description: "Se omitido, usa a primeira etapa 'aberta' do pipeline",
  })
  @IsOptional()
  @IsUUID()
  stageId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  presalesUserId?: string;

  /** CMCRM-014: lista fechada (D-LEGADO do dono, 08/11/2026) — ver `opportunity-origins.ts`. */
  @ApiProperty({ required: false, enum: OPPORTUNITY_ORIGINS })
  @IsOptional()
  @IsIn(OPPORTUNITY_ORIGINS)
  origin?: OpportunityOrigin;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(999999999999.99)
  value?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  expectedCloseDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  // Piloto cloudflare (15/12/2026): a coluna é inteira e o valor é percentual; antes aceitava
  // qualquer número (fracionário virava 500 no banco, 250 gravava).
  @IsInt()
  @Min(0)
  @Max(100)
  probability?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  nextAction?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  nextActionDate?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(1000, { each: true })
  risks?: string[];

  /** 0174: item do catálogo de verticais. Opcional no cadastro; obrigatória só no envio ao CMPCP. */
  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsUUID()
  verticalId?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsUUID()
  subverticalId?: string | null;

  /**
   * U-CRMB-22 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Valores de campo personalizado por
   * `fieldDefinitionId` — validados/gravados na MESMA transação de `create()`
   * (`CustomFieldValuesService.setManyOnCreate`): campo obrigatório ausente aqui é 400
   * atômico, não uma oportunidade criada sem o campo que a organização marcou como
   * obrigatório.
   */
  @ApiProperty({ required: false, type: Object, additionalProperties: true })
  @IsOptional()
  @IsObject()
  customFields?: Record<string, string | number | boolean | null>;
}

export const OPPORTUNITY_STATUSES = ["aberta", "ganha", "perdida"] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];
