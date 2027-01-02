import { apiGet, apiPatch, apiPost, apiPut } from "./client.js";
import type { CompletenessTrendDto, CountTrendDto } from "./trends.js";

/**
 * `GET /people/summary` (doc 21 Fase 2) — mesma correção de `CompaniesSummaryDto`: a faixa de
 * completude do cadastro passa a ser contada no banco, não sobre as 500 linhas que a lista traz.
 */
export interface PeopleSummaryDto {
  total: CountTrendDto;
  withRole: CompletenessTrendDto;
  withStance: CompletenessTrendDto;
  withEmail: CompletenessTrendDto;
  seriesAvailable: boolean;
  note: string | null;
  generatedAt: string;
}

export interface PersonListItemDto {
  id: string;
  name: string;
  title: string | null;
  department: string | null;
  emails: string[];
  phones: string[];
  /**
   * ⚠ Grafia `alta`/`media`/`baixa` (§4.2 do doc 14). O `AccountIntelligencePanel` usava
   * `alto`/`medio`/`baixo` na saída do agente de IA — as duas foram unificadas nesta grafia,
   * que é a persistida em banco; a outra passou a ser normalizada na leitura.
   */
  influence: string | null;
  decisionRole: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  /**
   * Fase 4 do doc 14 (escopos 5 e 6) — campos que a API de enriquecimento **já devolvia** e a
   * aba Pessoas descartava, mais os campos novos.
   */
  relationshipStrength: string | null;
  /** Postura (D11) — taxonomia `contact_stance`. NÃO é `decisionRole`. */
  stance: string | null;
  /** `nivelDecisao` cru da Econodata (C-LEVEL, DIREÇÃO, …) — vocabulário da fonte. */
  decisionLevel: string | null;
  linkedinUrl: string | null;
  photoUrl: string | null;
  preferredChannel: string | null;
  reportsToPersonId: string | null;
  enrichmentSource: string | null;
  /** Quando a FONTE observou os dados desta pessoa. */
  enrichmentObservedAt: string | null;
  /** doc 12 Fase 4 — nome da empresa vinculada atual (ou mais antiga, se nenhuma marcada como atual); null se sem vínculo. */
  companyName: string | null;
  lastInteractionAt: string | null;
  status: string;
  createdAt: string;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivada some de listagens por padrão. */
  archivedAt?: string | null;
  /** U-CRMB-22-LISTA (dono 09/11/2026) — valor (já formatado em label) por `fieldDefinitionId`, só dos campos `showInList`. */
  customFields: Record<string, string>;
}

export interface PersonCompanyLinkDto {
  companyId: string;
  companyName: string;
  title: string | null;
  department: string | null;
  isCurrent: boolean;
  linkType: string;
  partnerQualification?: string | null;
  partnerQualificationSource?: string | null;
  partnerQualificationAt?: string | null;
}

export interface PersonDetailDto extends PersonListItemDto {
  updatedAt: string;
  /** Titular anonimizado (LGPD): a ficha não se edita. */
  anonymizedAt?: string | null;
  companyLinks: PersonCompanyLinkDto[];
  /** ⚠ Dado pessoal sensível (LGPD) — limpo pelo direito ao esquecimento. */
  birthDate: string | null;
  birthDay?: number | null;
  birthMonth?: number | null;
  birthYear?: number | null;
  birthdayReminder?: boolean;
  socialLinks?: string[];
  joinedCompanyAt: string | null;
  language: string | null;
  timezone: string | null;
  notes: string | null;
  assistantName: string | null;
  assistantPhone: string | null;
  assistantEmail: string | null;
}

/** Uma pessoa no organograma da empresa, com a sugestão automática de gestor (escopo 7). */
export interface HierarchyNodeDto {
  id: string;
  name: string;
  title: string | null;
  department: string | null;
  decisionLevel: string | null;
  influence: string | null;
  decisionRole: string | null;
  stance: string | null;
  photoUrl: string | null;
  reportsToPersonId: string | null;
  /** Calculada por nível de decisão. **Nunca gravada** — o usuário confirma (D12). */
  suggestedManagerId: string | null;
  suggestedManagerName: string | null;
}

export interface CreatePersonPayload {
  name: string;
  title?: string;
  department?: string;
  emails?: string[];
  phones?: string[];
  influence?: string;
  decisionRole?: string;
  ownerUserId?: string;
  status?: string;
  companyId?: string;
  relationshipStrength?: string;
  stance?: string;
  birthDate?: string;
  birth?: { day: number; month: number; year?: number } | null;
  birthdayReminder?: boolean;
  socialLinks?: string[];
  joinedCompanyAt?: string;
  linkedinUrl?: string | null;
  photoUrl?: string;
  language?: string;
  timezone?: string;
  preferredChannel?: string;
  notes?: string;
  assistantName?: string;
  assistantPhone?: string;
  assistantEmail?: string;
  /** U-CRMB-22 (CMCRM-050) — por `fieldDefinitionId`, validado/gravado ATOMICAMENTE no create. */
  customFields?: Record<string, string | number | boolean | null>;
}

export type UpdatePersonPayload = Partial<Omit<CreatePersonPayload, "title">> & {
  /** `null` apaga o cargo. */
  title?: string | null;
  /** `updatedAt` lido pela tela: 409 se outra pessoa gravou depois. */
  expectedUpdatedAt?: string;
  /** D-ARQUIVAR — `true` arquiva (409 se houver oportunidade aberta); `false` desarquiva (só org_admin). */
  archived?: boolean;
};

export interface LinkCompanyPayload {
  companyId: string;
  title?: string;
  department?: string;
  isCurrent?: boolean;
  linkType?: string;
}

export function listPeople(
  query?: string,
  companyId?: string,
  includeArchived?: boolean,
  /** U-CRMB-22-LISTA (dono 09/11/2026) — os dois sempre juntos, mesma regra do backend. */
  customFieldId?: string,
  customFieldValue?: string,
): Promise<PersonListItemDto[]> {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim());
  if (companyId) params.set("companyId", companyId);
  if (includeArchived) params.set("includeArchived", "true");
  if (customFieldId) params.set("customFieldId", customFieldId);
  if (customFieldValue) params.set("customFieldValue", customFieldValue);
  const search = params.toString();
  return apiGet(`/people${search ? "?" + search : ""}`);
}

export function getPeopleSummary(): Promise<PeopleSummaryDto> {
  return apiGet("/people/summary");
}

export function getPerson(id: string): Promise<PersonDetailDto> {
  return apiGet(`/people/${id}`);
}

export function createPerson(
  payload: CreatePersonPayload,
  chave?: string,
): Promise<PersonListItemDto> {
  return apiPost("/people", payload, chave);
}

export function updatePerson(id: string, payload: UpdatePersonPayload): Promise<PersonListItemDto> {
  return apiPatch(`/people/${id}`, payload);
}

/** Organograma da empresa: vínculos atuais + sugestão por nível de decisão (escopo 7). */
export function getCompanyHierarchy(companyId: string): Promise<HierarchyNodeDto[]> {
  return apiGet(`/people/hierarchy/${companyId}`);
}

/**
 * Único caminho de escrita de "reporta a". Endpoint dedicado (e não um campo do
 * `PATCH /people/:id`) porque as guardas contra ciclo e contra pessoa de outra organização
 * vivem no serviço — um segundo caminho de escrita as contornaria.
 */
export function setReportsTo(
  personId: string,
  managerId: string | null,
  fromSuggestion = false,
): Promise<PersonListItemDto> {
  return apiPut(`/people/${personId}/reports-to`, { managerId, fromSuggestion });
}

export function linkPersonCompany(
  personId: string,
  link: { companyId: string; title?: string; linkType: string },
): Promise<unknown> {
  return apiPost(`/people/${personId}/companies`, link);
}

export interface AniversarioDto {
  personId: string;
  name: string;
  day: number;
  month: number;
  inDays: number;
}

export function listarAniversarios(): Promise<AniversarioDto[]> {
  return apiGet("/people/birthday-reminders");
}
