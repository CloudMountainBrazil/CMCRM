import { apiDownload, apiGet, apiPatch, apiPost } from "./client.js";

export type CommunicationStatus = "aguardando_humano" | "em_atendimento" | "resolvida";
export type MessageDirection = "inbound" | "outbound";
export type MessageKind = "text" | "template" | "media" | "note";

export interface CommunicationDto {
  id: string;
  channel: string;
  contactPhone: string;
  contactEmail: string | null;
  contactName: string | null;
  /** Fase 12 ampliada (11/08/2026): assunto real da thread (migration 0029) — null em threads antigas e em todo o canal 'whatsapp' (nunca teve conceito de assunto). */
  subject: string | null;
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
  /** Fase 12 ampliada (11/08/2026): direção da mensagem mais recente da thread — usado só pela tela de e-mail (pastas Caixa de entrada/Enviados, filtro client-side). Null quando a thread ainda não tem nenhuma mensagem (caso raro/de borda). */
  lastMessageDirection: MessageDirection | null;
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
  /** Fase 12 ampliada (11/08/2026): só têm efeito real para `channel === 'email'` — ignorados no ramo WhatsApp. */
  subject?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  /** HTML (rich text) do compose — sanitizado no servidor antes de enviar/persistir, ver `outbound-email-sanitize.ts`. */
  bodyHtml?: string;
}

export function listCommunications(params?: {
  status?: CommunicationStatus;
  companyId?: string;
  opportunityId?: string;
  /** Fase 12 ampliada: busca real (assunto/contato/corpo) — usado pela tela de e-mail. */
  search?: string;
}): Promise<CommunicationDto[]> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.companyId) query.set("companyId", params.companyId);
  if (params?.opportunityId) query.set("opportunityId", params.opportunityId);
  if (params?.search) query.set("search", params.search);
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

export function sendCommunicationMessage(
  id: string,
  payload: SendMessagePayload,
): Promise<CommunicationDto> {
  return apiPost(`/communications/${id}/messages`, payload);
}

export function downloadCommunicationAttachment(
  messageId: string,
  attachmentId: string,
): Promise<{ blob: Blob; fileName: string }> {
  return apiDownload(`/communications/messages/${messageId}/attachments/${attachmentId}`);
}
