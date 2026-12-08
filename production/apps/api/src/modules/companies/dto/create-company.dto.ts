import { ApiProperty } from "@nestjs/swagger";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  ValidateIf,
} from "class-validator";
import { IsValidCnpjIfPresent } from "./is-valid-cnpj-if-present.decorator.js";

export const COMPANY_TYPES = [
  "prospect",
  "cliente",
  "parceiro",
  "distribuidor",
  "integrador",
  "fornecedor",
  "concorrente",
  "orgao-publico",
  "inativa",
] as const;

export const COMPANY_POTENTIALS = ["alto", "medio", "baixo"] as const;

export class CreateCompanyDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  legalName?: string;

  /** Fase 4 do doc 19 — nome fantasia como APELIDO. Nunca substitui `name`. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  tradeName?: string;

  // CMCRM-022 (QA E2E 08/11/2026): nenhum ponto do caminho de criação validava o dígito
  // verificador do CNPJ -- "11.111.111/1111-11" era aceito. `@IsOptional()` continua pulando
  // a checagem quando o campo não vem no corpo (D-CNPJ-LEGADO).
  @ApiProperty({ required: false, description: "CNPJ da empresa, formatado ou só dígitos" })
  @IsOptional()
  @IsString()
  @IsValidCnpjIfPresent()
  taxId?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  domain?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  sector?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  segment?: string;

  @ApiProperty({ required: false, enum: COMPANY_TYPES })
  @IsOptional()
  @IsIn(COMPANY_TYPES)
  type?: (typeof COMPANY_TYPES)[number];

  /**
   * `null` = "Sem responsável" (limpa o dono no PATCH; na criação equivale a omitir). Validado
   * no serviço (`assertOwnerAssignable`: ativo e do mesmo tenant); trocar/limpar quem já tem
   * responsável exige `companies.owner.reassign` (`CompaniesService.update`).
   */
  @ApiProperty({ required: false, nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  ownerUserId?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  relationshipStatus?: string;

  @ApiProperty({ required: false, enum: COMPANY_POTENTIALS })
  @IsOptional()
  @IsIn(COMPANY_POTENTIALS)
  potential?: (typeof COMPANY_POTENTIALS)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  lastInteractionAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  lastInteractionSummary?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  nextAction?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  origin?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  /** `null` aceito (equivalente a omitir na criação; usado por `UpdateCompanyDto` para desvincular, doc 12 Fase 1). */
  @ApiProperty({
    required: false,
    nullable: true,
    description: "Grupo econômico ao qual a empresa pertence (doc 12 Fase 1)",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  economicGroupId?: string | null;

  /** doc 12 Fase 16 — gatilho real do enriquecimento automático de inteligência de conta (transição false→true em `CompaniesService`). */
  @ApiProperty({
    required: false,
    description:
      "Conta estratégica (doc 12 Fase 16) — marcar como true dispara enriquecimento automático real de contatos + análise de IA.",
  })
  @IsOptional()
  @IsBoolean()
  isStrategic?: boolean;

  /**
   * U-CRMB-22 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Valores de campo personalizado por
   * `fieldDefinitionId` — validados/gravados na MESMA transação de `create()`
   * (`CustomFieldValuesService.setManyOnCreate`): campo obrigatório ausente aqui é 400
   * atômico, não uma empresa criada sem o campo que a organização marcou como obrigatório.
   */
  @ApiProperty({ required: false, type: Object, additionalProperties: true })
  @IsOptional()
  @IsObject()
  customFields?: Record<string, string | number | boolean | null>;
}
