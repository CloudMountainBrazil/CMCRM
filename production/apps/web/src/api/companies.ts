import { apiGet, apiPatch, apiPost, apiUploadWithProgress } from "./client.js";
import type { CnpjEnrichmentDto } from "./cnpj-enrichment.js";
import type { CompletenessTrendDto, CountTrendDto } from "./trends.js";

/**
 * `GET /companies/summary` (doc 21 Fase 2) — a faixa da tela deixa de ser somada no browser.
 *
 * O motivo não é elegância: `GET /companies` corta em 500 linhas, sem paginação, e a faixa
 * contava o que por acaso veio. Acima de 500 empresas o denominador "de 900" que a Fase 1
 * colocou na `scale` do cartão virava "de 500" em silêncio. Contado no banco, ele é o número.
 */
export interface CompaniesSummaryDto {
  total: CountTrendDto;
  withCnpj: CompletenessTrendDto;
  withOwner: CompletenessTrendDto;
  enriched: CompletenessTrendDto;
  /** `false` enquanto a série não tiver pontos suficientes, ou para quem tem recorte de perfil. */
  seriesAvailable: boolean;
  /** Por que não há série, quando não há. Vai para a legenda, não para um `console.warn`. */
  note: string | null;
  generatedAt: string;
}

export interface CompanyListItemDto {
  id: string;
  name: string;
  legalName: string | null;
  taxId: string | null;
  domain: string | null;
  sector: string;
  segment: string | null;
  type: string;
  ownerUserId: string | null;
  ownerName: string | null;
  relationshipStatus: string;
  potential: string | null;
  lastInteractionAt: string | null;
  nextAction: string | null;
  tags: string[];
  /** doc 12 Fase 1 — grupo econômico ao qual a empresa pertence, opcional. */
  economicGroupId: string | null;
  economicGroupName: string | null;
  createdAt: string;
  /** U-CRMB-22-LISTA (dono 09/11/2026) — valor (já formatado em label) por `fieldDefinitionId`, só dos campos `showInList`. */
  customFields: Record<string, string>;
  /**
   * Fase 4 do doc 14 (escopo 4) — campos de enriquecimento. **Este era o achado**: o backend já
   * devolvia `cnaeCode`, `registrationStatus`, `companySize`, `address` e `enrichedAt` em
   * `GET /companies/:id` desde a migration 0022 e este arquivo **não declarava nenhum** — o dado
   * era buscado numa API externa, gravado, trafegado pela rede e descartado no cliente.
   */
  cnaeCode: string | null;
  cnaeDescription: string | null;
  registrationStatus: string | null;
  /** Enquadramento da Receita (ME/EPP/DEMAIS) — não confundir com `businessSize`. */
  companySize: string | null;
  /** Porte do perfil de negócio da Econodata (MICRO/PEQUENO/MEDIO/GRANDE). */
  businessSize: string | null;
  headcount: number | null;
  headcountMin: number | null;
  headcountMax: number | null;
  /** `numeric` do Postgres chega como string no JSON — formatar, nunca somar direto. */
  annualRevenue: string | null;
  annualRevenueMin: string | null;
  annualRevenueMax: string | null;
  enrichmentSource: string | null;
  enrichmentSources: string[];
  enrichedAt: string | null;
  /**
   * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — SOW/poder de compra materializados de
   * `account_intelligence_snapshots` (migration 0093). `null` = "sem estimativa" (sem análise,
   * ou o sentinela "sem base" do próprio agente) — NUNCA renderizar como 0%/"baixo", sempre o
   * rótulo "sem estimativa". `numeric` do Postgres chega como string, mesma regra de
   * `annualRevenue` acima.
   */
  sowPercent: string | null;
  purchasingPowerLevel: "alto" | "medio" | "baixo" | null;
  /** Confiança/data/modelo da MESMA análise que originou as duas estimativas acima. */
  aiConfidence: string | null;
  aiGeneratedAt: string | null;
  /** `null` quando a análise existe mas o viewer não tem `ai.governance` (mesma regra da aba Inteligência). */
  aiModel: string | null;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivada some de listagens por padrão. */
  archivedAt?: string | null;
}

export interface CompanyDetailDto extends Omit<CompanyListItemDto, "lastInteractionAt"> {
  lastInteractionAt: string | null;
  lastInteractionSummary: string | null;
  origin: string | null;
  /** doc 12 Fase 16 — marcar true dispara enriquecimento automático real de inteligência de conta (contatos + análise de IA). */
  isStrategic: boolean;
  updatedAt: string;
  cnaeSecondary: { code: string; description: string }[];
  legalNature: string | null;
  address: {
    street: string | null;
    number: string | null;
    complement: string | null;
    neighborhood: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
  } | null;
}

/** Filtros de enriquecimento resolvidos NO SERVIDOR (escopo 4) — varrem a base, não a página. */
export interface CompanyListFilters {
  /** Situação cadastral de risco: baixada, inapta, suspensa ou nula. */
  irregular?: boolean;
  businessSize?: string;
  headcountMin?: number;
  headcountMax?: number;
  /** 'enriquecida' | 'nao-enriquecida' */
  enrichment?: string;
  /** Obra F2 C4 — faixa aplica só sobre SOW real; `sowSemEstimativa` é o filtro oposto explícito. */
  sowMin?: number;
  sowMax?: number;
  sowSemEstimativa?: boolean;
  purchasingPowerLevel?: "alto" | "medio" | "baixo";
  purchasingPowerSemEstimativa?: boolean;
  /** D-ARQUIVAR — default (ausente/false) esconde empresa arquivada, como o backend já faz. */
  includeArchived?: boolean;
  /** U-CRMB-22-LISTA (dono 09/11/2026) — os dois sempre juntos, mesma regra do backend. */
  customFieldId?: string;
  customFieldValue?: string;
  /** Dono da conta (ES1): `true` devolve só contas sem responsável (e não arquivadas). */
  semDono?: boolean;
}

/** Obra F2 C4 — ausente mantém a ordenação de hoje (busca por relevância ou mais recente primeiro). */
export interface CompanyListSort {
  sortBy: "sow" | "poder_compra";
  sortDir: "asc" | "desc";
}

export interface CreateCompanyPayload {
  name: string;
  legalName?: string;
  /** Fase 4 do doc 19 — nome fantasia como APELIDO. Nunca substitui `name`. */
  tradeName?: string;
  taxId?: string;
  domain?: string;
  sector?: string;
  segment?: string;
  type?: string;
  ownerUserId?: string;
  relationshipStatus?: string;
  potential?: string;
  nextAction?: string;
  origin?: string;
  tags?: string[];
  economicGroupId?: string;
  isStrategic?: boolean;
  /** U-CRMB-22 (CMCRM-050) — por `fieldDefinitionId`, validado/gravado ATOMICAMENTE no create. */
  customFields?: Record<string, string | number | boolean | null>;
}

export type UpdateCompanyPayload = Partial<
  Omit<CreateCompanyPayload, "economicGroupId" | "ownerUserId" | "taxId">
> & {
  /** CRM-CNPJ — `null` APAGA o CNPJ (e a raiz); omitido = não mexe. */
  taxId?: string | null;
  economicGroupId?: string | null;
  /**
   * ES1 — `null` limpa o dono ("Sem responsável"). **Só enviar quando mudou**: o backend
   * recusa (403) trocar o dono de conta que já tem dono sem `companies.owner.reassign`, e não
   * revalida o dono quando o campo não vem (conta cujo dono ficou inativo continua editável).
   */
  ownerUserId?: string | null;
  /** D-ARQUIVAR — `true` arquiva (409 se houver oportunidade aberta); `false` desarquiva (só org_admin). */
  archived?: boolean;
};

export interface ImportCompaniesResult {
  imported: number;
  skipped: { row: number; reason: string; existingCompanyId?: string }[];
}

/** Obra F2 C4 — extraído de `listCompanies` só para não passar o limite de complexidade cognitiva do lint. */
function applyEstimateFilterParams(params: URLSearchParams, filters?: CompanyListFilters): void {
  if (filters?.sowSemEstimativa) {
    params.set("sowSemEstimativa", "true");
  } else {
    if (filters?.sowMin !== undefined) params.set("sowMin", String(filters.sowMin));
    if (filters?.sowMax !== undefined) params.set("sowMax", String(filters.sowMax));
  }
  if (filters?.purchasingPowerSemEstimativa) {
    params.set("purchasingPowerSemEstimativa", "true");
  } else if (filters?.purchasingPowerLevel) {
    params.set("purchasingPowerLevel", filters.purchasingPowerLevel);
  }
}

export function listCompanies(
  query?: string,
  filters?: CompanyListFilters,
  sort?: CompanyListSort,
): Promise<CompanyListItemDto[]> {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim());
  if (filters?.irregular) params.set("irregular", "true");
  if (filters?.businessSize) params.set("businessSize", filters.businessSize);
  if (filters?.headcountMin !== undefined) params.set("headcountMin", String(filters.headcountMin));
  if (filters?.headcountMax !== undefined) params.set("headcountMax", String(filters.headcountMax));
  if (filters?.enrichment) params.set("enrichment", filters.enrichment);
  if (filters?.includeArchived) params.set("includeArchived", "true");
  if (filters?.customFieldId) params.set("customFieldId", filters.customFieldId);
  if (filters?.customFieldValue) params.set("customFieldValue", filters.customFieldValue);
  if (filters?.semDono) params.set("semDono", "true");
  applyEstimateFilterParams(params, filters);
  if (sort) {
    params.set("sortBy", sort.sortBy);
    params.set("sortDir", sort.sortDir);
  }
  const search = params.toString();
  const suffix = search ? `?${search}` : "";
  return apiGet(`/companies${suffix}`);
}

export function getCompaniesSummary(): Promise<CompaniesSummaryDto> {
  return apiGet("/companies/summary");
}

export function getCompany(id: string): Promise<CompanyDetailDto> {
  return apiGet(`/companies/${id}`);
}

export function createCompany(
  payload: CreateCompanyPayload,
  chave?: string,
): Promise<CompanyDetailDto> {
  return apiPost("/companies", payload, chave);
}

/** Veredito de vínculo econômico, provado só com dado público (D04 — nenhum consumo pago). */
export type CnpjLinkVerdict =
  | "mesma-empresa"
  | "grupo-por-holding"
  | "sem-grupo-socio-exterior"
  | "sugestao-por-pessoa-fisica"
  | "sem-vinculo";

export interface CnpjAnalysisCompanyDto {
  id: string;
  name: string;
  taxId: string | null;
  cnpjRoot: string | null;
  economicGroupId: string | null;
}

export interface CnpjAnalysisDto {
  enrichment: CnpjEnrichmentDto;
  verdict: CnpjLinkVerdict;
  explanation: string;
  sameRootCompanies: CnpjAnalysisCompanyDto[];
  holding: {
    partnerName: string;
    partnerRoot: string;
    /** CNPJ da matriz da holding, MONTADO a partir da raiz de 8 dígitos (achado A03). */
    cnpjMatriz: string;
    legalName: string | null;
    registrationStatus: string | null;
    existingCompanyId: string | null;
  } | null;
  personSuggestions: {
    partnerName: string;
    partnerDocument: string;
    companies: CnpjAnalysisCompanyDto[];
  }[];
  foreignPartners: { name: string; country: string | null }[];
}

/** Consulta o CNPJ e o vínculo econômico SEM criar nada — é o passo que a pessoa vê antes de decidir. */
export function analyzeCnpj(cnpj: string): Promise<CnpjAnalysisDto> {
  return apiPost("/companies/cnpj-analysis", { cnpj });
}

export interface CreateCompanyWithGroupPayload {
  company: CreateCompanyPayload;
  holdingCnpj: string;
  holdingName?: string;
  groupName: string;
}

export interface CreateCompanyWithGroupResult {
  company: CompanyDetailDto;
  /** `null`: cadastrada sem grupo (holding ou grupo fora da carteira de quem cadastrou). */
  group: { id: string; name: string } | null;
  /** `null`: a holding está fora da carteira; a resposta não diz se ela existe. */
  holdingCompanyId: string | null;
  holdingAlreadyExisted: boolean;
}

/** Cria a empresa E o grupo econômico com a holding como cabeça, numa chamada só. */
export function createCompanyWithHoldingGroup(
  payload: CreateCompanyWithGroupPayload,
  chave?: string,
): Promise<CreateCompanyWithGroupResult> {
  return apiPost("/economic-groups/from-cnpj", payload, chave);
}

export function updateCompany(
  id: string,
  payload: UpdateCompanyPayload,
): Promise<CompanyDetailDto> {
  return apiPatch(`/companies/${id}`, payload);
}

/**
 * Fase 3 (doc 14 §2, escopo 6) — import de CSV com progresso real, para o `FileDropzone`. O backend
 * passou a aplicar allowlist (só CSV) e o limite de upload da organização em vez dos 10MB cravados
 * em `main.ts`.
 *
 * `dryRun` (U-CRMB-13, QA F2 08/11/2026, CMCRM-032): quando `true`, o backend só valida e devolve
 * a prévia (linha a linha, válida/inválida) — NADA é gravado. O `ImportCompaniesDialog` chama com
 * `true` no drop do arquivo e só manda `false` (o padrão) depois que a pessoa confirma a prévia.
 */
export function importCompaniesCsvWithProgress(
  file: File,
  onProgress: (percent: number) => void,
  dryRun = false,
): Promise<ImportCompaniesResult> {
  const path = dryRun ? "/companies/import?dryRun=true" : "/companies/import";
  return apiUploadWithProgress<ImportCompaniesResult>(path, file, onProgress);
}

/**
 * ES1 (fila de contas sem dono) — `PATCH /companies/sem-dono/:id/dono`. 200 atribuiu; 403 sem
 * `companies.owner.queue`/escrita; 409 a conta já tem responsável (alguém chegou antes); 422 o
 * dono escolhido não é usuário ativo desta organização. Quem chama distingue por `ApiError.status`.
 */
export function assignUnownedCompany(
  id: string,
  payload: { ownerUserId: string },
): Promise<CompanyDetailDto> {
  return apiPatch(`/companies/sem-dono/${id}/dono`, payload);
}
