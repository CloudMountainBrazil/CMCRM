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
  /** doc 19 Fase 3: quantas mensagens a conversa tem — o número que todo cliente de e-mail mostra ao lado do assunto. */
  messageCount: number;
  /** doc 19 Fase 3: alguma mensagem da conversa tem anexo (o clipe da lista). */
  hasAttachments: boolean;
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

/** doc 19 Fase 3: endereço como ele aparece no cabeçalho do e-mail. `name` é null quando o cabeçalho traz só o endereço. */
export interface EmailAddressDto {
  address: string;
  name: string | null;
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
  /** doc 19 Fase 3 (A05): remetente REAL desta mensagem. Null em mensagem anterior à migration 0067 — e nesse caso a tela DIZ que não sabe, em vez de mostrar o contato da thread como se fosse o remetente conferido. */
  fromAddress: string | null;
  fromName: string | null;
  /** Destinatários desta mensagem. **`null` é "não sabemos"; `[]` é "sabemos, e não havia ninguém"** — a tela trata os dois de forma diferente, de propósito (D08). */
  toAddresses: EmailAddressDto[] | null;
  ccAddresses: EmailAddressDto[] | null;
  /** Cópia oculta — só existe no que este sistema enviou; e-mail recebido nunca revela o Cco de quem o mandou. */
  bccAddresses: EmailAddressDto[] | null;
  /** Assunto DESTA mensagem, que pode divergir do assunto da thread (`Re:`, `Fwd:`). */
  subject: string | null;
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
  return apiGet(`/communications${qs ? "?" + qs : ""}`);
}

/** doc 21 Fase 3 — uma célula da grade dia x hora do mapa de contato. */
export interface ContactMapCellDto {
  /** 0 = domingo … 6 = sábado, no fuso da organização. */
  weekday: number;
  /** 0 … 23, no fuso da organização. */
  hour: number;
  count: number;
}

export interface ContactMapDto {
  /**
   * Fuso IANA em que dia e hora foram apurados — o da ORGANIZAÇÃO, não UTC. A tela mostra o
   * identificador junto do mapa: "15h" sem fuso é um número sem significado, e este é o único
   * lugar do produto onde a hora do dia é o próprio dado (o resto da série é bucketizado em
   * UTC, ver `apps/api/src/modules/communications/contact-map.ts`).
   */
  timezone: string;
  /** Só as células com pelo menos uma resposta; as ausentes valem zero. */
  cells: ContactMapCellDto[];
  total: number;
  peak: ContactMapCellDto | null;
}

/** Respostas recebidas por dia da semana e hora, já no escopo de visibilidade do perfil. */
export function getContactMap(): Promise<ContactMapDto> {
  return apiGet("/communications/contact-map");
}

/**
 * CMCRM-030 (QA F4, 10/11/2026): abre uma thread NOVA (contato que ainda não tem nenhuma
 * conversa) e envia a primeira mensagem — `POST /communications` (U-CRMA-26), já real desde
 * a F2, só sem tela nenhuma que o chamasse até aqui.
 */
export interface CreateCommunicationPayload {
  to: string[];
  cc?: string[];
  bcc?: string[];
  contactName?: string;
  subject: string;
  body: string;
  bodyHtml?: string;
  companyId?: string;
  opportunityId?: string;
}

export function createCommunication(
  payload: CreateCommunicationPayload,
): Promise<CommunicationDto> {
  return apiPost("/communications", payload);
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

export function updateCommunicationStatus(
  id: string,
  status: "em_atendimento" | "resolvida",
): Promise<unknown> {
  return apiPatch(`/communications/${id}`, { status });
}
