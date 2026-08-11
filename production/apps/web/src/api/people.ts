import { apiGet, apiPatch, apiPost } from "./client.js";

export interface PersonListItemDto {
  id: string;
  name: string;
  title: string | null;
  department: string | null;
  emails: string[];
  phones: string[];
  influence: string | null;
  decisionRole: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  /** doc 12 Fase 4 — nome da empresa vinculada atual (ou mais antiga, se nenhuma marcada como atual); null se sem vínculo. */
  companyName: string | null;
  lastInteractionAt: string | null;
  status: string;
  createdAt: string;
}

export interface PersonCompanyLinkDto {
  companyId: string;
  companyName: string;
  title: string | null;
  department: string | null;
  isCurrent: boolean;
  linkType: string;
}

export interface PersonDetailDto extends PersonListItemDto {
  relationshipStrength: string | null;
  updatedAt: string;
  companyLinks: PersonCompanyLinkDto[];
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
}

export type UpdatePersonPayload = Partial<CreatePersonPayload>;

export interface LinkCompanyPayload {
  companyId: string;
  title?: string;
  department?: string;
  isCurrent?: boolean;
  linkType?: string;
}

export function listPeople(query?: string, companyId?: string): Promise<PersonListItemDto[]> {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim());
  if (companyId) params.set("companyId", companyId);
  const search = params.toString();
  return apiGet(`/people${search ? `?${search}` : ""}`);
}

export function getPerson(id: string): Promise<PersonDetailDto> {
  return apiGet(`/people/${id}`);
}

export function createPerson(payload: CreatePersonPayload): Promise<PersonListItemDto> {
  return apiPost("/people", payload);
}

export function updatePerson(id: string, payload: UpdatePersonPayload): Promise<PersonListItemDto> {
  return apiPatch(`/people/${id}`, payload);
}

export function linkPersonToCompany(
  id: string,
  payload: LinkCompanyPayload,
): Promise<{ linked: true }> {
  return apiPost(`/people/${id}/companies`, payload);
}
