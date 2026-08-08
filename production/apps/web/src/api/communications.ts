import { apiGet, apiPatch, apiPost } from "./client.js";

export type CommunicationStatus = "aguardando_humano" | "em_atendimento" | "resolvida";
export type MessageDirection = "inbound" | "outbound";
export type MessageKind = "text" | "template" | "media" | "note";

export interface CommunicationDto {
  id: string;
  channel: string;
  contactPhone: string;
  contactName: string | null;
  status: CommunicationStatus;
  companyId: string | null;
  companyName: string | null;
  opportunityId: string | null;
  opportunityName: string | null;
  personId: string | null;
  personName: string | null;
  assigneeUserId: string | null;
  assigneeUserName: string | null;
  createdByUserId: string | null;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CommunicationMessageDto {
  id: string;
  direction: MessageDirection;
  kind: MessageKind;
  body: string | null;
  waMessageId: string | null;
  deliveryStatus: string | null;
  authorUserId: string | null;
  authorName: string | null;
  sentAt: string;
}

export interface SendMessagePayload {
  body: string;
  kind: MessageKind;
}

export function listCommunications(params?: { status?: CommunicationStatus; companyId?: string; opportunityId?: string }): Promise<CommunicationDto[]> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.companyId) query.set("companyId", params.companyId);
  if (params?.opportunityId) query.set("opportunityId", params.opportunityId);
  const qs = query.toString();
  return apiGet(`/communications${qs ? `?${qs}` : ""}`);
}

export function getCommunication(id: string): Promise<CommunicationDto> {
  return apiGet(`/communications/${id}`);
}

export function listCommunicationMessages(id: string): Promise<CommunicationMessageDto[]> {
  return apiGet(`/communications/${id}/messages`);
}

export function claimCommunication(id: string): Promise<CommunicationDto> {
  return apiPatch(`/communications/${id}/claim`);
}

export function sendCommunicationMessage(id: string, payload: SendMessagePayload): Promise<CommunicationDto> {
  return apiPost(`/communications/${id}/messages`, payload);
}
