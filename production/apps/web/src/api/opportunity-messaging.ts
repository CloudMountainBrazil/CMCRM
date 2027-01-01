import { apiDownload, apiGet, apiPost } from "./client.js";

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
  demandId: string | null;
  demandRef: string | null;
  demandSequence: number | null;
  deliveryStatus: "pendente" | "entregue" | "falhou" | "nao_enviada" | null;
  deliveryError: string | null;
  /** O CMPCP não respondeu e o envio será repetido; `em` é a hora da próxima tentativa. */
  proximaTentativa?: { em: string | null } | null;
  readAt: string | null;
  attachments: OpportunityMessageAttachmentDto[];
}

export interface EnvioAoCmpcpDto {
  disponivel: boolean;
  motivo: string | null;
  demandas: Array<{ id: string; demandRef: string; sequence: number; titulo: string | null }>;
}

export interface OpportunityMessageThreadDto {
  /** `null` quando a oportunidade ainda não tem thread nenhuma (nenhuma mensagem trocada). */
  id: string | null;
  opportunityId: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  awaitingComercialResponse: boolean;
  envio: EnvioAoCmpcpDto;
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
 * O texto vai no CORPO, nunca no endereço: a linha do pedido é repetida no registro de erros dos
 * intermediários (R11-07). `messageId` nasce na tela e se mantém na repetição: a mensagem não sai
 * em dobro. Só texto: arquivo segue pela demanda.
 */
export function sendOpportunityMessage(
  opportunityId: string,
  payload: { body: string; demandId: string; messageId: string },
): Promise<OpportunityMessageDto> {
  return apiPost(`/opportunity-messaging/opportunities/${opportunityId}/messages`, payload);
}

export function retryOpportunityMessage(
  opportunityId: string,
  messageId: string,
): Promise<OpportunityMessageDto> {
  return apiPost(
    `/opportunity-messaging/opportunities/${opportunityId}/messages/${messageId}/retry`,
  );
}

export function markOpportunityMessagesRead(opportunityId: string): Promise<{ lidas: number }> {
  return apiPost(`/opportunity-messaging/opportunities/${opportunityId}/read`);
}

/** Mesmo formato de `downloadCommunicationAttachment` (`communications.ts`) — binário real,
 * nome do arquivo vindo de `Content-Disposition`. */
export function downloadOpportunityMessageAttachment(
  messageId: string,
  attachmentId: string,
): Promise<{ blob: Blob; fileName: string }> {
  return apiDownload(`/opportunity-messaging/messages/${messageId}/attachments/${attachmentId}`);
}
