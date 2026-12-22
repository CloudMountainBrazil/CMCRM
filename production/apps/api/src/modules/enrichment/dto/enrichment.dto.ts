import { ApiProperty } from "@nestjs/swagger";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
} from "class-validator";
import { ECONODATA_BUCKETS } from "../econodata.client.js";
import { FIELD_LABELS } from "../enrichment-fields.js";

/**
 * Disparo manual de enriquecimento (D07: manual + agendado + teto — **nunca** automático na
 * criação).
 */
export class RunEnrichmentDto {
  /**
   * Buckets Econodata desta execução. Ausente = o conjunto padrão do cliente, que
   * deliberadamente **exclui `perfilNegocio`** (o mais caro por larga margem e o único cujo
   * shape não foi exercitado ao vivo). "Sob demanda" é literal: cada bucket custa tokens.
   */
  @ApiProperty({ required: false, isArray: true, enum: ECONODATA_BUCKETS })
  @IsOptional()
  @IsArray()
  @IsIn(ECONODATA_BUCKETS, { each: true })
  buckets?: (typeof ECONODATA_BUCKETS)[number][];

  /**
   * Puxa o organograma **completo** paginado além do preview do bucket. Custa por pessoa
   * entregue — uma empresa grande tem milhares (4.103 decisores no CNPJ usado para validar o
   * contrato), então isto nunca é o default.
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  includeFullOrgChart?: boolean;
}

/** Marca um campo como editado à mão — a partir daí nenhum enriquecimento o sobrescreve. */
/**
 * Chaves que o usuário pode corrigir à mão. Allowlist explícita (Baixo B2 da revisão de segurança
 * da Fase 4): sem ela, qualquer string virava uma linha nova em `company_enrichment_fields` —
 * crescimento ilimitado numa tabela que a ficha lê inteira, mais uma linha de `audit_log` por
 * escrita.
 */
export const EDITABLE_ENRICHMENT_FIELDS = Object.keys(FIELD_LABELS);

export class SetManualFieldDto {
  @ApiProperty({ enum: EDITABLE_ENRICHMENT_FIELDS })
  @IsString()
  @MinLength(1)
  @IsIn(EDITABLE_ENRICHMENT_FIELDS)
  fieldKey!: string;

  /**
   * `unknown` de propósito: o valor de um campo enriquecido pode ser escalar, objeto
   * (endereço) ou lista (sócios). A validação de forma pertence a quem conhece o campo, não a
   * um DTO genérico.
   */
  @ApiProperty({ required: false })
  @IsOptional()
  value?: unknown;
}

export class UpdateEnrichmentSettingsDto {
  /** `null` = sem teto (escolha explícita do admin). */
  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  monthlyTokenCap?: number | null;

  /** Dias entre re-enriquecimentos automáticos. `0` = desligado (default). */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  refreshDays?: number;

  /** N014: importar pessoas (decisores) da Econodata. Desligado por padrão. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  decisionMakersEnabled?: boolean;

  /** Obrigatório para LIGAR: o administrador leu o aviso e validou o fornecedor. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  supplierNoticeAccepted?: boolean;
}
