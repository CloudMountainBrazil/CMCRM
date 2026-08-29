/**
 * F5 (mensageria interna Comercial↔PreSales) — shape de resposta, campos em camelCase
 * espelhando as colunas das três tabelas novas (migration 0081). Mesmo padrão de
 * `CommunicationMessageAttachmentDto`: sem decorators de `class-validator` porque nenhum destes
 * tipos é corpo de requisição (o envio usa multipart + query string, não JSON) — só formas de
 * retorno.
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
