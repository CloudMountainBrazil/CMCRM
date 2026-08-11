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

export type UpdateActivityPayload = Partial<CreateActivityPayload>;

export function listActivities(params?: {
  companyId?: string;
  opportunityId?: string;
  personId?: string;
}): Promise<ActivityDto[]> {
  const query = new URLSearchParams();
  if (params?.companyId) query.set("companyId", params.companyId);
  if (params?.opportunityId) query.set("opportunityId", params.opportunityId);
  if (params?.personId) query.set("personId", params.personId);
  const qs = query.toString();
  return apiGet(`/activities${qs ? `?${qs}` : ""}`);
}

export function createActivity(payload: CreateActivityPayload): Promise<ActivityDto> {
  return apiPost("/activities", payload);
}

export function updateActivity(id: string, payload: UpdateActivityPayload): Promise<ActivityDto> {
  return apiPatch(`/activities/${id}`, payload);
}
