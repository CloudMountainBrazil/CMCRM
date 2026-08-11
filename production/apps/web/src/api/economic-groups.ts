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
}

export interface EconomicGroupCompanyDto {
  id: string;
  name: string;
  segment: string | null;
  sector: string;
  type: string;
  relationshipStatus: string;
  openPipelineValue: number;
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
  wonPipelineValue: number;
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

export type UpdateEconomicGroupPayload = Partial<CreateEconomicGroupPayload>;

export function listEconomicGroups(query?: string): Promise<EconomicGroupListItemDto[]> {
  const search = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  return apiGet(`/economic-groups${search}`);
}

export function getEconomicGroup(id: string): Promise<EconomicGroupDetailDto> {
  return apiGet(`/economic-groups/${id}`);
}

export function createEconomicGroup(
  payload: CreateEconomicGroupPayload,
): Promise<EconomicGroupDetailDto> {
  return apiPost("/economic-groups", payload);
}

export function updateEconomicGroup(
  id: string,
  payload: UpdateEconomicGroupPayload,
): Promise<EconomicGroupDetailDto> {
  return apiPatch(`/economic-groups/${id}`, payload);
}

export function linkCompanyToGroup(groupId: string, companyId: string): Promise<unknown> {
  return apiPost(`/economic-groups/${groupId}/companies`, { companyId });
}

export function unlinkCompanyFromGroup(groupId: string, companyId: string): Promise<unknown> {
  return apiDelete(`/economic-groups/${groupId}/companies/${companyId}`);
}

export function addKeyPerson(
  groupId: string,
  personId: string,
  note?: string,
): Promise<EconomicGroupKeyPersonDto> {
  return apiPost(`/economic-groups/${groupId}/key-people`, { personId, note });
}

export function removeKeyPerson(groupId: string, personId: string): Promise<unknown> {
  return apiDelete(`/economic-groups/${groupId}/key-people/${personId}`);
}
