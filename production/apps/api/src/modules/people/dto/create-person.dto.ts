import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";

/**
 * ⚠ **Grafia unificada nesta fase** (§4.2 do doc 14). Havia duas em produção: esta
 * (`alta/media/baixa`, feminino, concordando com "influência") e `alto/medio/baixo`, usada pela
 * saída do agente de inteligência de conta e refletida no `AccountIntelligencePanel`. Vence
 * esta, porque é a que está PERSISTIDA em coluna de banco — a outra vive só no JSON de uma
 * resposta de LLM, que passou a ser normalizado na leitura. Nenhum dado precisou ser reescrito.
 *
 * A lista também existe como taxonomia (`contact_influence`, migration 0050): esta constante
 * segue sendo o contrato do DTO, e o serviço valida contra o banco — ver
 * `PeopleService.assertTaxonomyTerm`.
 */
export const PERSON_INFLUENCES = ["alta", "media", "baixa"] as const;
export const PERSON_STATUSES = ["ativo", "inativo"] as const;

/**
 * `relationship_strength` existe como coluna desde o início e **nunca foi usada em lugar
 * nenhum** — achado do escopo 5. Passa a ser gravável e exibida.
 */
export const PERSON_RELATIONSHIP_STRENGTHS = ["forte", "media", "fraca"] as const;

/** Canal preferido de contato (D13). */
export const PERSON_PREFERRED_CHANNELS = [
  "email",
  "telefone",
  "whatsapp",
  "linkedin",
  "presencial",
] as const;
export const PERSON_DECISION_ROLES = [
  "decisor-economico",
  "decisor-tecnico",
  "comprador",
  "usuario",
  "influenciador",
  "patrocinador",
  "detrator",
  "juridico",
  "financeiro",
  "consultor",
  "desconhecido",
] as const;

/** R4-3-007: dia e mês, com o ano só quando a pessoa o informou. */
export class BirthDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(31)
  day!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1900)
  year?: number | null;
}

export class CreatePersonDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emails?: string[];

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  phones?: string[];

  @ApiProperty({ required: false, enum: PERSON_INFLUENCES })
  @IsOptional()
  @IsIn(PERSON_INFLUENCES)
  influence?: (typeof PERSON_INFLUENCES)[number];

  @ApiProperty({ required: false, enum: PERSON_DECISION_ROLES })
  @IsOptional()
  @IsIn(PERSON_DECISION_ROLES)
  decisionRole?: (typeof PERSON_DECISION_ROLES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  lastInteractionAt?: string;

  @ApiProperty({ required: false, enum: PERSON_STATUSES })
  @IsOptional()
  @IsIn(PERSON_STATUSES)
  status?: (typeof PERSON_STATUSES)[number];

  /** Vincula a uma empresa já na criação (opcional) — mesmo padrão de `PersonCompanyLink`. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  // --- Fase 4 do doc 14 (escopos 5 e 6) ---------------------------------------------------

  /**
   * **Postura** (D11) — campo NOVO, taxonomia `contact_stance`. NÃO confundir com
   * `decisionRole`: aquele é o PAPEL da pessoa na decisão, este é a ATITUDE dela em relação a
   * nós. É por isso que nenhum termo de postura se chama "patrocinador" (§4.2): esse slug já
   * existe em `decisionRole` e ter os dois na mesma ficha seria ilegível.
   *
   * Validado contra `taxonomy_terms` no serviço, não por `@IsIn` — a lista é dado, não código
   * (é o que a Fase 3 criou `taxonomy_terms` para resolver, §4.3 item 20a).
   */
  @ApiProperty({ required: false, description: "Taxonomia contact_stance" })
  @IsOptional()
  @IsString()
  stance?: string;

  @ApiProperty({ required: false, enum: PERSON_RELATIONSHIP_STRENGTHS })
  @IsOptional()
  @IsIn(PERSON_RELATIONSHIP_STRENGTHS)
  relationshipStrength?: (typeof PERSON_RELATIONSHIP_STRENGTHS)[number];

  /**
   * ⚠ **Dado pessoal sensível (LGPD).** Entra na anonimização de `PrivacyService` e no
   * catálogo de retenção da Fase 1 — ver `RETENTION_DATA_TYPES`.
   */
  @ApiProperty({ required: false, description: "AAAA-MM-DD. Dado pessoal sensível (LGPD)." })
  @IsOptional()
  @IsISO8601()
  birthDate?: string;

  @ApiProperty({ required: false, nullable: true, type: BirthDto, description: "null apaga" })
  @IsOptional()
  @ValidateNested()
  @Type(() => BirthDto)
  birth?: BirthDto | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  birthdayReminder?: boolean;

  @ApiProperty({ required: false, type: [String], description: "Links de outras redes" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsUrl({ protocols: ["http", "https"], require_protocol: true }, { each: true })
  socialLinks?: string[];

  @ApiProperty({ required: false, description: "AAAA-MM-DD" })
  @IsOptional()
  @IsISO8601()
  joinedCompanyAt?: string;

  /**
   * ⚠ `@IsUrl` com protocolo restrito, não `@IsString` (Baixo B3 da revisão de segurança da Fase
   * 4): os dois são renderizados em `href`/`src` na aba Pessoas, e um usuário com permissão de
   * escrita poderia gravar `javascript:…` para um colega do mesmo tenant clicar. O CSP bloqueia
   * hoje, mas a mitigação é externa a este módulo.
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUrl({ protocols: ["http", "https"], require_protocol: true })
  linkedinUrl?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUrl({ protocols: ["http", "https"], require_protocol: true })
  photoUrl?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  language?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiProperty({ required: false, enum: PERSON_PREFERRED_CHANNELS })
  @IsOptional()
  @IsIn(PERSON_PREFERRED_CHANNELS)
  preferredChannel?: (typeof PERSON_PREFERRED_CHANNELS)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  notes?: string;

  /** Assistente/gatekeeper — os três campos do grupo pedido em D13. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  assistantName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  assistantPhone?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  assistantEmail?: string;

  /**
   * U-CRMB-22 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Valores de campo personalizado por
   * `fieldDefinitionId` — validados/gravados dentro da MESMA transação de `create()`
   * (`CustomFieldValuesService.setManyOnCreate`), nunca num segundo PUT depois: campo
   * obrigatório ausente aqui é 400 atômico, não uma pessoa criada sem o campo que a
   * organização marcou como obrigatório.
   */
  @ApiProperty({ required: false, type: Object, additionalProperties: true })
  @IsOptional()
  @IsObject()
  customFields?: Record<string, string | number | boolean | null>;
}

/**
 * ⚠ `reportsToPersonId` **não** entra neste DTO de propósito. O vínculo de hierarquia tem duas
 * guardas obrigatórias (ciclo e pessoa de outro tenant, escopo 7) e elas vivem em
 * `PeopleService.setReportsTo`. Se o `PATCH /people/:id` genérico aceitasse o campo, existiria
 * um segundo caminho de escrita que não passa pelas validações — a classe exata de falha
 * registrada em `feedback_precedencia_dado_nao_confiavel_criacao_execucao`. O endpoint dedicado
 * é `PUT /people/:id/reports-to`.
 */
export class SetReportsToDto {
  @ApiProperty({
    required: false,
    nullable: true,
    description: "Pessoa a quem esta reporta. `null` remove o vínculo.",
  })
  @IsOptional()
  @IsUUID()
  managerId?: string | null;

  /** `true` quando o usuário está confirmando a sugestão automática — registrado na auditoria. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  fromSuggestion?: boolean;
}
