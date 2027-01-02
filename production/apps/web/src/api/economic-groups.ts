import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export interface EconomicGroupListItemDto {
  id: string;
  name: string;
  controllingCompanyId: string | null;
  controllingCompanyName: string | null;
  sector: string;
  regions: string[];
  estimatedRevenue: string | null;
  potential: string | null;
  classification: string | null;
  responsibleUserId: string | null;
  responsibleName: string | null;
  summary: string | null;
  risks: string[];
  notes: string | null;
  tags: string[];
  lastReviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  companyCount: number;
  openPipelineValue: number;
  openPipelineValueByCurrency?: Record<string, number>;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivado some de listagens por padrão. */
  archivedAt?: string | null;
}

export interface EconomicGroupCompanyDto {
  id: string;
  name: string;
  segment: string | null;
  sector: string;
  type: string;
  relationshipStatus: string;
  openPipelineValue: number;
  openPipelineValueByCurrency?: Record<string, number>;
}

export interface EconomicGroupKeyPersonDto {
  id: string;
  personId: string;
  personName: string;
  personTitle: string | null;
  note: string | null;
  createdAt: string;
}

export interface EconomicGroupOpportunityDto {
  id: string;
  name: string;
  companyId: string;
  companyName: string;
  stageName: string;
  status: string;
  value: string;
  /** Moeda da oportunidade (a API já devolve; CRM-FINAL5). */
  currency: string;
  nextAction: string | null;
  risks: string[];
}

export interface EconomicGroupActivityDto {
  id: string;
  kind: string;
  subject: string;
  occurredAt: string;
  companyId: string | null;
  companyName: string | null;
}

export interface EconomicGroupDocumentDto {
  id: string;
  fileName: string;
  status: string;
  companyId: string | null;
  companyName: string | null;
  createdAt: string;
}

export interface EconomicGroupIntelligenceDto {
  companiesCount: number;
  keyPeopleCount: number;
  openPipelineValue: number;
  openPipelineValueByCurrency?: Record<string, number>;
  wonPipelineValue: number;
  wonPipelineValueByCurrency?: Record<string, number>;
  riskyOpportunitiesCount: number;
  lastActivityAt: string | null;
}

export interface EconomicGroupDetailDto extends EconomicGroupListItemDto {
  companies: EconomicGroupCompanyDto[];
  keyPeople: EconomicGroupKeyPersonDto[];
  opportunities: EconomicGroupOpportunityDto[];
  recentActivities: EconomicGroupActivityDto[];
  recentDocuments: EconomicGroupDocumentDto[];
  intelligence: EconomicGroupIntelligenceDto;
}

export interface CreateEconomicGroupPayload {
  name: string;
  controllingCompanyId?: string;
  sector?: string;
  regions?: string[];
  estimatedRevenue?: string;
  potential?: string;
  classification?: string;
  responsibleUserId?: string;
  summary?: string;
  risks?: string[];
  notes?: string;
  tags?: string[];
  lastReviewedAt?: string;
}

export type UpdateEconomicGroupPayload = Partial<
  Omit<CreateEconomicGroupPayload, "classification" | "potential" | "summary" | "notes">
> & {
  /** CRM-CNPJ — `null` apaga o campo opcional; omitido = não mexe. */
  classification?: string | null;
  potential?: string | null;
  summary?: string | null;
  notes?: string | null;
  /** D-ARQUIVAR — `true` arquiva, `false` desarquiva (só org_admin); incondicional para grupo econômico. */
  archived?: boolean;
};

export function listEconomicGroups(
  query?: string,
  includeArchived?: boolean,
): Promise<EconomicGroupListItemDto[]> {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim());
  if (includeArchived) params.set("includeArchived", "true");
  const search = params.toString();
  return apiGet(`/economic-groups${search ? "?" + search : ""}`);
}

export function getEconomicGroup(id: string): Promise<EconomicGroupDetailDto> {
  return apiGet(`/economic-groups/${id}`);
}

export function createEconomicGroup(
  payload: CreateEconomicGroupPayload,
  chave?: string,
): Promise<EconomicGroupDetailDto> {
  return apiPost("/economic-groups", payload, chave);
}

export function updateEconomicGroup(
  id: string,
  payload: UpdateEconomicGroupPayload,
): Promise<EconomicGroupDetailDto> {
  return apiPatch(`/economic-groups/${id}`, payload);
}

export function linkCompanyToGroup(
  groupId: string,
  companyId: string,
  chave?: string,
): Promise<unknown> {
  return apiPost(`/economic-groups/${groupId}/companies`, { companyId }, chave);
}

export function unlinkCompanyFromGroup(groupId: string, companyId: string): Promise<unknown> {
  return apiDelete(`/economic-groups/${groupId}/companies/${companyId}`);
}

export function addKeyPerson(
  groupId: string,
  personId: string,
  note?: string,
  chave?: string,
): Promise<EconomicGroupKeyPersonDto> {
  return apiPost(`/economic-groups/${groupId}/key-people`, { personId, note }, chave);
}

export function removeKeyPerson(groupId: string, personId: string): Promise<unknown> {
  return apiDelete(`/economic-groups/${groupId}/key-people/${personId}`);
}
