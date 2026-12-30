/**
 * F5 (mensageria interna Comercial↔PreSales) — shape de resposta, campos em camelCase
 * espelhando as colunas das três tabelas novas (migration 0081). Mesmo padrão de
 * `CommunicationMessageAttachmentDto`: sem decorators de `class-validator` porque nenhum destes
 * tipos é corpo de requisição (o envio é JSON validado no serviço) — só formas de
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
  demandId: string | null;
  demandRef: string | null;
  demandSequence: number | null;
  /** Só das enviadas daqui. `nao_enviada`: histórico anterior ao envio ao CMPCP. */
  deliveryStatus: "pendente" | "entregue" | "falhou" | "nao_enviada" | null;
  deliveryError: string | null;
  /** Enviada: quando o CMPCP avisou a leitura. Recebida: quando foi aberta aqui. */
  readAt: string | null;
  attachments: OpportunityMessageAttachmentDto[];
}

/** R10-01: se dá para enviar, por que não, e as demandas que a pessoa pode escolher. */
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
