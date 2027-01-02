import { apiGet, apiPatch, apiPost } from "./client.js";

export type ActivityKind = "ligacao" | "email" | "reuniao" | "nota";

export interface ActivityDto {
  id: string;
  kind: ActivityKind;
  subject: string;
  notes: string | null;
  occurredAt: string;
  companyId: string | null;
  companyName: string | null;
  opportunityId: string | null;
  opportunityName: string | null;
  personId: string | null;
  personName: string | null;
  createdByUserId: string | null;
  createdByUserName: string | null;
  createdAt: string;
  updatedAt: string;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivada some de listagens por padrão. */
  archivedAt?: string | null;
}

export interface CreateActivityPayload {
  kind: ActivityKind;
  subject: string;
  notes?: string;
  occurredAt?: string;
  companyId?: string;
  opportunityId?: string;
  personId?: string;
}

export type UpdateActivityPayload = Partial<CreateActivityPayload> & {
  /** D-ARQUIVAR — `true` arquiva, `false` desarquiva (só org_admin); incondicional para atividade. */
  archived?: boolean;
};

export function listActivities(params?: {
  companyId?: string;
  opportunityId?: string;
  personId?: string;
  includeArchived?: boolean;
}): Promise<ActivityDto[]> {
  const query = new URLSearchParams();
  if (params?.companyId) query.set("companyId", params.companyId);
  if (params?.opportunityId) query.set("opportunityId", params.opportunityId);
  if (params?.personId) query.set("personId", params.personId);
  if (params?.includeArchived) query.set("includeArchived", "true");
  const qs = query.toString();
  return apiGet(`/activities${qs ? "?" + qs : ""}`);
}

export function createActivity(
  payload: CreateActivityPayload,
  chave?: string,
): Promise<ActivityDto> {
  return apiPost("/activities", payload, chave);
}

export function updateActivity(id: string, payload: UpdateActivityPayload): Promise<ActivityDto> {
  return apiPatch(`/activities/${id}`, payload);
}
