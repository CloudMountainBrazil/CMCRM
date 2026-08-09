import { apiDownload, apiGet, apiPatch, apiPost } from "./client.js";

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

/** Fase 12 (doc 12): 'pendente' (scan real ainda não rodou) | 'limpo' | 'infectado' | 'erro' — só 'limpo' pode ser baixado. */
export type AttachmentScanStatus = "pendente" | "limpo" | "infectado" | "erro";

export interface CommunicationMessageAttachmentDto {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: string;
  scanStatus: AttachmentScanStatus;
  /** `Content-ID` do anexo (sem `<>`) quando referenciado via `cid:` no HTML do e-mail — ex. logo de assinatura embutido. Null para anexo comum. */
  contentId: string | null;
}

export interface CommunicationMessageDto {
  id: string;
  direction: MessageDirection;
  kind: MessageKind;
  body: string | null;
  /** HTML real já sanitizado no servidor (Fase 12) — null quando a mensagem só tinha texto puro. */
  bodyHtml: string | null;
  waMessageId: string | null;
  deliveryStatus: string | null;
  authorUserId: string | null;
  authorName: string | null;
  sentAt: string;
  attachments: CommunicationMessageAttachmentDto[];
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

export function downloadCommunicationAttachment(messageId: string, attachmentId: string): Promise<{ blob: Blob; fileName: string }> {
  return apiDownload(`/communications/messages/${messageId}/attachments/${attachmentId}`);
}
