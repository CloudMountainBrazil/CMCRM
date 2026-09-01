import { apiDownload, apiGet, apiUploadWithProgress, ApiError } from "./client.js";
import { getActiveUser } from "../auth/sessao.js";
import { API_BASE_URL } from "./base-url.js";

/**
 * F5 — mensageria interna Comercial↔PreSales, thread por oportunidade (`OpportunityMessaging`
 * do backend, base `/opportunity-messaging`). Tipos espelhando
 * `apps/api/src/modules/opportunity-messaging/dto/opportunity-message.dto.ts` — nomeados
 * exatamente como lá para não haver dúvida de qual DTO cada tipo representa.
 */

export type OpportunityMessageSenderSide = "comercial" | "presales";

export type OpportunityMessageAttachmentStatus = "processando" | "limpo" | "infectado" | "falha";

export interface OpportunityMessageAttachmentDto {
  id: string;
  messageId: string;
  fileName: string;
  declaredMimeType: string;
  detectedMimeType: string | null;
  sizeBytes: number;
  status: OpportunityMessageAttachmentStatus;
  scanVerdict: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface OpportunityMessageDto {
  id: string;
  threadId: string;
  opportunityId: string;
  senderSide: OpportunityMessageSenderSide;
  senderUserId: string | null;
  senderDisplayName: string;
  body: string | null;
  createdAt: string;
  attachments: OpportunityMessageAttachmentDto[];
}

export interface OpportunityMessageThreadDto {
  /** `null` quando a oportunidade ainda não tem thread nenhuma (nenhuma mensagem trocada). */
  id: string | null;
  opportunityId: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  awaitingComercialResponse: boolean;
  messages: OpportunityMessageDto[];
}

export function getOpportunityMessages(
  opportunityId: string,
): Promise<OpportunityMessageThreadDto> {
  return apiGet(`/opportunity-messaging/opportunities/${opportunityId}/messages`);
}

/**
 * Inbox agregada de "Mensagens" (`MessagesPage.tsx`) desde que a integração WhatsApp Cloud API
 * foi descontinuada — TODAS as threads com atividade que o viewer enxerga (não só as
 * pendentes de resposta do Comercial, que alimentam o Meu Dia), mais recente primeiro.
 */
export interface OpportunityMessageThreadSummaryDto {
  id: string;
  opportunityId: string;
  opportunityName: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  awaitingComercialResponse: boolean;
}

export function listOpportunityMessageThreads(): Promise<OpportunityMessageThreadSummaryDto[]> {
  return apiGet("/opportunity-messaging/threads");
}

/**
 * Envio real — mesmo padrão de `uploadDocument` (`documents.ts`): texto vai em QUERY STRING
 * (`?body=...`), não como campo multipart, porque o controller lê `@Query("body")` em vez de
 * iterar `request.parts()` misturando arquivo+texto. O arquivo é OPCIONAL (0 ou 1) — o backend
 * recusa com 400 só quando nem texto nem arquivo vierem; esta função não duplica essa
 * validação, deixa a mensagem real do servidor subir como `ApiError`.
 *
 * `onProgress` é opcional (mesma dupla `uploadDocument`/`uploadDocumentWithProgress`): quando
 * informado E há arquivo, o envio usa `apiUploadWithProgress` (XHR, único jeito de medir
 * progresso de upload — `fetch` não expõe isso). Sem arquivo, ou sem `onProgress`, cai no
 * `fetch` direto de sempre (não `apiUpload()` de `client.ts`, que não aceita query string
 * extra) — mesmo mecanismo de autenticação/erro de `apiUpload`/`uploadDocument`. O composer
 * desta aba (F5) não passa `onProgress` hoje — sem barra própria, `framer-motion` não é
 * dependência deste app —, mas a função aceita o parâmetro para não fechar a porta de um
 * indicador de progresso futuro sem mudar a assinatura.
 */
export async function sendOpportunityMessage(
  opportunityId: string,
  payload: { body?: string; file?: File },
  onProgress?: (percent: number) => void,
): Promise<OpportunityMessageDto> {
  const params = new URLSearchParams();
  if (payload.body) params.set("body", payload.body);
  const query = params.toString();
  const path = `/opportunity-messaging/opportunities/${opportunityId}/messages${query ? "?" + query : ""}`;

  if (payload.file && onProgress) {
    return apiUploadWithProgress<OpportunityMessageDto>(path, payload.file, onProgress);
  }

  const apiBaseUrl = API_BASE_URL;
  const user = await getActiveUser();
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  if (payload.file) form.set("file", payload.file);
  const response = await fetch(`${apiBaseUrl}${path}`, { method: "POST", headers, body: form });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `upload -> ${response.status}`);
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<OpportunityMessageDto>;
}

/** Mesmo formato de `downloadCommunicationAttachment` (`communications.ts`) — binário real,
 * nome do arquivo vindo de `Content-Disposition`. */
export function downloadOpportunityMessageAttachment(
  messageId: string,
  attachmentId: string,
): Promise<{ blob: Blob; fileName: string }> {
  return apiDownload(`/opportunity-messaging/messages/${messageId}/attachments/${attachmentId}`);
}
