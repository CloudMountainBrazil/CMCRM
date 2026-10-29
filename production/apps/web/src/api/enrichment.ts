import { apiGet, apiPatch, apiPost } from "./client.js";

/**
 * Fase 4 do doc 14 — orquestrador único de enriquecimento (BrasilAPI + Econodata) com
 * **proveniência por campo**.
 */

export interface EnrichmentFieldDto {
  /** Chave estável do campo no vocabulário do CRM (`legalName`, `headcount`, …). */
  fieldKey: string;
  value: unknown;
  /** 'brasilapi' | 'econodata' | 'manual' */
  source: string | null;
  /**
   * De onde DENTRO da fonte o dado veio. A Econodata devolve isto por dado — "Linkedin" para
   * headcount, "Rankings setoriais" para faturamento, "Presumido" quando ela mesma estimou.
   */
  sourceDetail: string | null;
  /** 'alta' | 'media' | 'baixa' */
  confidence: string | null;
  /** Quando a FONTE observou o dado. Diferente de `updatedAt`, que é quando consultamos. */
  observedAt: string | null;
  updatedAt: string;
  /** `true` = editado à mão; nenhum enriquecimento sobrescreve. */
  isManual: boolean;
  /** O que a fonte trouxe e NÃO foi gravado por causa da edição manual. */
  suggestedValue: unknown;
  suggestedSource: string | null;
  suggestedAt: string | null;
}

export interface EnrichmentRunDto {
  id: string;
  /** 'em_execucao' | 'concluido' | 'parcial' | 'falha' | 'bloqueado_cota' */
  status: string;
  triggerType: string;
  sources: string[];
  buckets: string[];
  estimatedTokens: number | null;
  tokensCharged: number;
  fieldsWritten: number;
  fieldsSkippedManual: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface EnrichmentQuotaDto {
  monthlyTokenCap: number | null;
  currentMonthTokens: number;
  remaining: number | null;
  usageMonth: string | null;
  refreshDays: number;
  econodataConfigured: boolean;
  /** Saldo real na Econodata — o endpoint do provedor é gratuito. */
  providerBalance: number | null;
  providerBalanceError: string | null;
}

export interface CompanyEnrichmentDto {
  companyId: string;
  fields: EnrichmentFieldDto[];
  latestRun: EnrichmentRunDto | null;
  quota: EnrichmentQuotaDto;
}

export function getCompanyEnrichment(companyId: string): Promise<CompanyEnrichmentDto> {
  return apiGet(`/companies/${companyId}/enrichment`);
}

export function listEnrichmentRuns(companyId: string): Promise<EnrichmentRunDto[]> {
  return apiGet(`/companies/${companyId}/enrichment/runs`);
}

export function runEnrichment(
  companyId: string,
  options?: { buckets?: string[]; includeFullOrgChart?: boolean },
): Promise<EnrichmentRunDto> {
  return apiPost(`/companies/${companyId}/enrichment/run`, options ?? {});
}

/** Corrige um campo à mão — a partir daqui ele fica protegido de qualquer enriquecimento. */
export function setEnrichmentField(
  companyId: string,
  fieldKey: string,
  value: unknown,
): Promise<EnrichmentFieldDto> {
  return apiPatch(`/companies/${companyId}/enrichment/field`, { fieldKey, value });
}

export function getEnrichmentQuota(): Promise<EnrichmentQuotaDto> {
  return apiGet("/enrichment/quota");
}

export function updateEnrichmentSettings(payload: {
  monthlyTokenCap?: number | null;
  refreshDays?: number;
}): Promise<EnrichmentQuotaDto> {
  return apiPatch("/enrichment/settings", payload);
}

/**
 * Rótulo em português de cada campo. Espelha `FIELD_LABELS` de
 * `apps/api/src/modules/enrichment/enrichment-fields.ts` — os dois precisam concordar, e o
 * backend é a referência.
 */
export const ENRICHMENT_FIELD_LABELS: Record<string, string> = {
  legalName: "Razão social",
  tradeName: "Nome fantasia",
  cnaeCode: "CNAE principal",
  cnaeDescription: "Atividade principal",
  cnaeSecondary: "Atividades secundárias",
  registrationStatus: "Situação cadastral",
  registrationStatusReason: "Motivo da situação",
  registrationStatusDate: "Data da situação",
  legalNature: "Natureza jurídica",
  companySize: "Porte (Receita Federal)",
  businessSize: "Porte (perfil de negócio)",
  address: "Endereço",
  headcount: "Funcionários",
  annualRevenue: "Faturamento anual",
  groupHeadcount: "Funcionários (matriz + filiais)",
  groupAnnualRevenue: "Faturamento (matriz + filiais)",
  technologies: "Tecnologias em uso",
  websites: "Sites",
  socialProfiles: "Redes sociais",
  partners: "Quadro societário",
  phones: "Telefones",
  publicEmails: "E-mails públicos",
  sectorEmails: "E-mails por setor",
  registryEmail: "E-mail na Receita",
  openedOn: "Data de abertura",
  shareCapital: "Capital social",
  taxRegime: "Regime tributário",
  simplesStatus: "Simples Nacional",
  meiStatus: "MEI",
  branchType: "Matriz ou filial",
  legalNatureCode: "Código da natureza jurídica",
  companySizeCode: "Código do porte",
  municipalityIbgeCode: "Código IBGE do município",
  sectors: "Setores",
  activityLevel: "Nível de atividade",
  unitType: "Tipo de unidade",
  governmentReceipts: "Recebimentos de governo",
  foreignTrade: "Comércio exterior",
  sectorGrowth: "Crescimento do setor",
  decisionMakerCount: "Decisores mapeados na fonte",
};

/**
 * TAREFA X2 (Fase 2) — "brasilapi" deixou de significar o fornecedor BrasilAPI (o enriquecimento
 * agora fala só com o data-proxy do CMSaaS, que escolhe entre opencnpj/minhareceita/brasilapi por
 * trás); o rótulo da CATEGORIA ficou só "Receita Federal" e o provider real aparece à parte, em
 * `sourceDetail` (`FieldRow`, `CompanyEnrichmentCard.tsx`) — "Receita Federal (BrasilAPI)" ficaria
 * errado sempre que o provider real da chamada não fosse literalmente a BrasilAPI.
 */
export const ENRICHMENT_SOURCE_LABELS: Record<string, string> = {
  brasilapi: "Receita Federal",
  econodata: "Econodata",
  manual: "Editado por você",
};

/**
 * Situações cadastrais que são **risco comercial** (escopo 4). Mesma lista do backend
 * (`isIrregularRegistration`), comparada sem acento e em maiúsculas porque as duas fontes
 * escrevem diferente: a BrasilAPI devolve "Baixada", a Econodata devolve "BAIXADA".
 */
const IRREGULAR = new Set(["BAIXADA", "INAPTA", "SUSPENSA", "NULA"]);

export function isIrregularRegistration(status: string | null | undefined): boolean {
  if (!status) return false;
  return IRREGULAR.has(
    status
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toUpperCase(),
  );
}
