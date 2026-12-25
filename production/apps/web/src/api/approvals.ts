import { apiGet, apiPatch, apiPost } from "./client.js";
import type { ProposalDetailDto } from "./proposals.js";

export type ApprovalCategory = "comerciais" | "dados" | "comunicacao" | "ia";
export type ApprovalStatus = "pendente" | "aprovada" | "rejeitada" | "parcial";
export type ApprovalItemStatus = "pendente" | "aprovado" | "rejeitado";
export type ApprovalItemDecision = "aprovado" | "rejeitado";

/**
 * `actionArgs` real de uma sugestão de agente de IA (categoria "ia", Fase 10) — só
 * `create_task` tem executor real nesta fase (ver `ai-approval-decision.listener.ts`).
 */
export interface AiSuggestionActionArgs {
  title?: string;
  description?: string;
  dueInDays?: number;
  /** doc 12 §3 Fase 13 — rascunho real de resposta (actionType 'draft_communication_reply'). */
  body?: string;
  contactUpdate?: { email: string; name?: string; field: "phone" | "title"; value: string };
  /** Fase 14 Tema 3 (correção do descarte silencioso) — actionType 'create_lead': e-mail sem empresa conhecida, sinal real de oportunidade. */
  leadContactName?: string;
  leadChannelHandle?: string;
  leadMessage?: string;
  /** CMCRM-052 (QA F2, 08/11/2026) — actionType 'mark_opportunity_at_risk' (Inteligência de Oportunidade/Gestor Comercial): motivo real do risco, grava em `opportunities.risks` ao Aprovar. */
  reason?: string;
  opportunityId?: string;
  /** CMCRM-052 — actionType 'update_lead_field' (Qualidade do CRM): campo/valor reais a gravar no lead ao Aprovar. */
  field?: string;
  value?: string;
}

/**
 * Achado da revisão de segurança da Fase 10 (Médio #1): payload completo da sugestão de IA
 * (`agentKey`/`actionType`/`actionArgs`) — precisa chegar até a UI para o aprovador ver o
 * texto real que a ação vai gravar, não só o `label` resumido/truncado.
 */
export interface ApprovalItemAiPayload {
  agentKey?: string;
  aiRunId?: string;
  actionType?: string;
  actionArgs?: AiSuggestionActionArgs;
}

export interface ApprovalItemDto {
  id: string;
  proposalItemId: string | null;
  label: string;
  status: ApprovalItemStatus;
  decidedByUserId: string | null;
  decidedAt: string | null;
  payload: ApprovalItemAiPayload | null;
  /** U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — justificativa da decisão, null enquanto pendente. */
  decisionJustification: string | null;
  decidedByUserName?: string | null;
  /**
   * CRM-NEG D2 — o servidor responde, por item pendente de desconto, se ESTE usuário pode
   * aprovar/rejeitar (a mesma alçada do `PATCH`). `null`/ausente = não se aplica: a tela usa
   * só a capacidade `approvals.decide`, como antes.
   */
  viewerCanApprove?: boolean | null;
  viewerCanReject?: boolean | null;
}

export interface ApprovalDto {
  id: string;
  category: ApprovalCategory;
  subject: string;
  requestedByUserId: string | null;
  requestedByUserName: string | null;
  relatedOpportunityId: string | null;
  relatedProposalId: string | null;
  /** doc 12 §3 Fase 13 — alvo real do agente Comunicação (communications não liga a lead/oportunidade). */
  relatedCompanyId: string | null;
  companyName?: string | null;
  opportunityName?: string | null;
  evidence: string | null;
  status: ApprovalStatus;
  createdAt: string;
  updatedAt: string;
  /** CRM-NEG D2 — quem decide (gestor direto ou Administrador), só para leitura de quem não decide. */
  deciderLabel?: string | null;
  /** Quem vê é quem pediu e a organização não libera decidir o próprio pedido (regra do servidor). */
  viewerIsRequester?: boolean;
  items: ApprovalItemDto[];
}

export interface SubmitProposalResult {
  requiresApproval: boolean;
  proposal?: ProposalDetailDto;
  approval?: ApprovalDto;
}

/**
 * Fila real de aprovações (Fase 9, doc 10 §3, módulo `approvals`) — só a categoria
 * 'comerciais' (desconto de proposta acima do limite da organização) tem dado real nesta
 * fase; 'dados'/'comunicacao'/'ia' aguardam `ai-agents` (Fase 10).
 */
/** O contador da barra, sem trazer a fila. */
export function countPendingApprovals(): Promise<{ count: number }> {
  return apiGet("/approvals/pending-count");
}

export function listApprovals(): Promise<ApprovalDto[]> {
  return apiGet("/approvals");
}

/**
 * Único caminho real para enviar uma proposta (Fase 9): dentro do limite de desconto,
 * `requiresApproval:false` e a proposta já vem 'enviada'; acima, `requiresApproval:true` e
 * a aprovação real criada — a proposta fica 'aguardando_aprovacao' até a decisão.
 */
export function submitProposalForApproval(proposalId: string): Promise<SubmitProposalResult> {
  return apiPost("/approvals/proposal-submissions", { proposalId });
}

/**
 * Decisão real por item (aprovação parcial real) — restrita a Gestor Comercial/Administrador
 * no backend. `justification` (U-CRMB-14, QA F2 08/11/2026, CMCRM-033) é obrigatória — "toda
 * decisão exige justificativa" (D-AUTOAPROVACAO, dono, 08/11/2026). O servidor também recusa
 * (409) quando quem decide é quem solicitou, a não ser que a organização ligue a exceção em
 * `discountSelfDecisionAllowed`.
 */
export function decideApprovalItem(
  approvalId: string,
  itemId: string,
  decision: ApprovalItemDecision,
  justification: string,
): Promise<ApprovalDto> {
  return apiPatch(`/approvals/${approvalId}/items/${itemId}`, { decision, justification });
}
