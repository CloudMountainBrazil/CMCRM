import { apiGet, apiPost } from "./client.js";

/**
 * Fase 0 do doc 20 — cliente do instrumento de autonomia (`/ai/autonomy`). Três leituras e uma
 * decisão, na mesma ordem em que a tela de Autonomia as apresenta: quanto é aceito, o que é
 * reversível de fato, o que já pode ser proposto ao dono, e o aval dele.
 */

export interface AcceptanceRowDto {
  actionType: string;
  label: string;
  approved: number;
  rejected: number;
  /** `aprovados / (aprovados + rejeitados)`. `null` quando nenhum humano decidiu ainda. */
  acceptanceRate: number | null;
  humanDecisions: number;
  distinctDeciders: number;
  firstDecisionAt: string | null;
  lastDecisionAt: string | null;
  pending: number;
  oldestPendingAt: string | null;
  /** Limite superior do IC 95% da rejeição real (regra dos três) — a incerteza ao lado da taxa. */
  rejectionUpperBound: number | null;
}

export type UndoVerdict = "reverte" | "reverte_com_lacuna" | "nao_reverte";

export interface EligibilityRowDto {
  actionType: string;
  label: string;
  agentKeys: string[];
  entityTables: string[];
  undoVerdict: UndoVerdict;
  undoBranch: string;
  undoReason: string;
  blockedByD02: boolean;
  manualReason?: string;
  eligible: boolean;
  undoEntries: number;
  undoneEntries: number;
  entriesMissingPreviousValue: number;
}

export interface PromotionThresholdDto {
  minAcceptanceRate: number;
  minHumanDecisions: number;
  minDistinctDeciders: number;
  windowDays: number;
}

export interface PromotionProposalDto {
  actionType: string;
  label: string;
  agentKeys: string[];
  acceptance: AcceptanceRowDto;
  eligible: boolean;
  /** Fase 1 do doc 20 — o veredito do desfazer, separado da elegibilidade para promoção. */
  undoVerdict: UndoVerdict;
  blockedByD02: boolean;
  manualReason?: string;
  automatic: boolean;
  meetsThreshold: boolean;
  blockers: string[];
  lastDecision: {
    state: "proposta" | "aprovada" | "recusada";
    decidedAt: string | null;
    decidedByUserName: string | null;
    note: string | null;
  } | null;
}

export function getAcceptance(): Promise<{ windowDays: number; rows: AcceptanceRowDto[] }> {
  return apiGet("/ai/autonomy/acceptance");
}

export function getEligibility(): Promise<EligibilityRowDto[]> {
  return apiGet("/ai/autonomy/eligibility");
}

export function listPromotionProposals(): Promise<{
  threshold: PromotionThresholdDto;
  proposals: PromotionProposalDto[];
}> {
  return apiGet("/ai/autonomy/proposals");
}

export function decidePromotion(
  actionType: string,
  body: { state: "aprovada" | "recusada"; note?: string },
): Promise<{ id: string; actionType: string; state: string; decidedAt: string }> {
  return apiPost(`/ai/autonomy/promotions/${encodeURIComponent(actionType)}`, body);
}
