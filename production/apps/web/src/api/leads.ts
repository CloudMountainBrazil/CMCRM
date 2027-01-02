import type { LicitacaoInformada } from "./licitacoes.js";
import { apiGet, apiPatch, apiPost } from "./client.js";

export type LeadOrigin =
  | "whatsapp"
  | "formulario"
  | "email"
  | "evento"
  | "indicacao"
  | "importacao"
  | "api"
  | "integracao"
  | "licitacao"
  | "manual";
export type LeadStatus = "novo" | "em-qualificacao" | "qualificado" | "descartado" | "convertido";

export type LeadScoreSeverity = "frio" | "neutro" | "quente";

export interface LeadAmbiguousMatch {
  companyId: string;
  confidence?: number;
}

export interface LeadDto {
  id: string;
  contactName: string | null;
  origin: LeadOrigin;
  status: LeadStatus;
  statusReason?: string | null;
  channelHandle: string;
  message: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  convertedCompanyId: string | null;
  /** doc 12 Fase 4 — nome da empresa gerada pela conversão; null se o lead nunca foi convertido. */
  convertedCompanyName: string | null;
  convertedOpportunityId: string | null;
  ambiguousMatches: LeadAmbiguousMatch[];
  /** Fase 10 (doc 10 §3): true enquanto existe uma sugestão real de agente de IA pendente de decisão na fila de Aprovações (categoria 'ia') para este lead. */
  aiSuggestionPending: boolean;
  /** Doc 05 "pontuação de lead vira mecanismo" (13/10/2026): calculado em memória pela API, sem coluna própria. */
  score: number;
  scoreSeverity: LeadScoreSeverity;
  createdAt: string;
  updatedAt: string;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivado some de listagens por padrão. */
  archivedAt?: string | null;
  /** U-CRMB-22-LISTA (dono 09/11/2026) — valor (já formatado em label) por `fieldDefinitionId`, só dos campos `showInList`. */
  customFields: Record<string, string>;
}

export interface CreateLeadPayload {
  contactName?: string;
  origin: LeadOrigin;
  channelHandle: string;
  message?: string;
  ownerUserId?: string;
  /** Identifica a licitação do lead; havendo outro lead dela, o servidor recusa com os candidatos. */
  bid?: LicitacaoInformada;
  distinctFrom?: string[];
  /** U-CRMB-22 (CMCRM-050) — por `fieldDefinitionId`, validado/gravado ATOMICAMENTE no create. */
  customFields?: Record<string, string | number | boolean | null>;
}

export type UpdateLeadPayload = Partial<CreateLeadPayload> & {
  /** Motivo de qualificar ou descartar. */
  statusReason?: string;
  status?: LeadStatus;
  /** D-ARQUIVAR — `true` arquiva, `false` desarquiva (só org_admin); incondicional para lead. */
  archived?: boolean;
};

export interface ConvertLeadPayload {
  companyId: string;
  opportunityName: string;
  value?: number;
  ownerUserId?: string;
  /** Valor por lote da licitação; presente, a soma vale no lugar de `value`. */
  lots?: { item: number; value: number }[];
}

/**
 * Resposta de `POST /leads/:id/convert` não documentada explicitamente no contrato desta
 * fase — assumimos o mesmo padrão de mutação usado no resto do módulo (retorna o `Lead`
 * atualizado, já com `convertedCompanyId`/`convertedOpportunityId` preenchidos), já que é
 * o formato mínimo suficiente para navegar à oportunidade recém-criada. Se o backend real
 * devolver algo diferente (ex.: `{ lead, opportunity }`), ajustar aqui é a única mudança
 * necessária no frontend.
 */
export type ConvertLeadResult = LeadDto;

/**
 * Leads reais (Fase 3, doc 10 §3, módulo `leads`) — esta fase só cobre leitura/gestão do
 * lead e conversão manual; o fluxo de conversão a partir da fila de Comunicações
 * (`ConvertLeadDialog` do protótipo) é da Fase 5 (módulo `communications`), fora de escopo.
 */
export function listLeads(
  includeArchived?: boolean,
  /** U-CRMB-22-LISTA (dono 09/11/2026) — os dois sempre juntos, mesma regra do backend. */
  customFieldId?: string,
  customFieldValue?: string,
): Promise<LeadDto[]> {
  const params = new URLSearchParams();
  if (includeArchived) params.set("includeArchived", "true");
  if (customFieldId) params.set("customFieldId", customFieldId);
  if (customFieldValue) params.set("customFieldValue", customFieldValue);
  const search = params.toString();
  return apiGet(`/leads${search ? "?" + search : ""}`);
}

export function getLead(id: string): Promise<LeadDto> {
  return apiGet(`/leads/${id}`);
}

export function createLead(payload: CreateLeadPayload, chave?: string): Promise<LeadDto> {
  return apiPost("/leads", payload, chave);
}

export function updateLead(id: string, payload: UpdateLeadPayload): Promise<LeadDto> {
  return apiPatch(`/leads/${id}`, payload);
}

export function convertLead(
  id: string,
  payload: ConvertLeadPayload,
  chave?: string,
): Promise<ConvertLeadResult> {
  return apiPost(`/leads/${id}/convert`, payload, chave);
}

/**
 * Explicação em texto da pontuação do lead (Fase 4, K-E2) — botão "Por que esta pontuação?"
 * da ficha, DISTINTO do "Analisar com IA" (`runAgent`, `api/ai.ts`): uma chamada de prompt
 * único, faturável pelo CMSaaS, sob demanda e cacheada no backend (`ai_runs`). Chamar de novo
 * para o mesmo lead não gera uma segunda cobrança — o backend devolve `cached: true`.
 */
export interface LeadScoreExplanationDto {
  explanation: string;
  cached: boolean;
  generatedAt: string;
}

export function getLeadScoreExplanation(id: string): Promise<LeadScoreExplanationDto> {
  return apiPost(`/leads/${id}/score-explanation`);
}

/** A licitação do lead (ou `null`), com os lotes que ainda podem receber valor por ele. */
export interface LicitacaoDoLead {
  orgao: string;
  processo: string | null;
  numero: string | null;
  ano: number;
  lote: string | null;
  /** Objeto do lote separado. */
  loteObjeto?: string | null;
  entradaId: string | null;
  /** Há publicação parecida esperando uma pessoa decidir se é a mesma compra. */
  repetida?: boolean;
  itens: { item: number; descricao: string; valorEstimado: number | null }[];
}

export function getLeadBid(id: string): Promise<{ bid: LicitacaoDoLead | null }> {
  return apiGet(`/leads/${id}/licitacao`);
}

export function linkLeadToOpportunity(id: string, opportunityId: string): Promise<unknown> {
  return apiPost(`/leads/${id}/vincular-oportunidade`, { opportunityId });
}
