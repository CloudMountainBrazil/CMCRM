import { apiGet, apiPatch, apiPost } from "./client.js";

export type ProposalStatus = "rascunho" | "enviada" | "aceita" | "recusada";

export interface ProposalItemDto {
  id: string;
  productId: string | null;
  productName: string | null;
  description: string;
  /** Vêm como string do backend (tipo `numeric` do Postgres) — converta antes de formatar. */
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  lineTotal: string;
}

export interface ProposalListItemDto {
  id: string;
  opportunityId: string;
  version: number;
  status: ProposalStatus;
  currency: string;
  totalValue: string;
  validUntil: string | null;
  conditions: string | null;
  responsibleUserId: string | null;
  responsibleUserName: string | null;
  createdByUserId: string | null;
  createdByUserName: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
}

export interface ProposalDetailDto extends ProposalListItemDto {
  items: ProposalItemDto[];
}

export interface CreateProposalItemPayload {
  productId: string;
  quantity: number;
  discountPercent?: number;
}

export interface CreateProposalPayload {
  opportunityId: string;
  currency?: string;
  validUntil?: string;
  conditions?: string;
  responsibleUserId?: string;
  items: CreateProposalItemPayload[];
}

export interface UpdateProposalPayload {
  status?: ProposalStatus;
  conditions?: string;
  validUntil?: string;
  responsibleUserId?: string;
}

/**
 * Propostas reais vinculadas a uma oportunidade (Fase 8, doc 10 §3, módulo `proposals`) —
 * evolução real da aba "Propostas" da Oportunidade 360 (antes um placeholder honesto,
 * `ModuleNotBuiltYet`, apontando para esta fase).
 */
export function listProposalsByOpportunity(opportunityId: string): Promise<ProposalListItemDto[]> {
  return apiGet(`/proposals?opportunityId=${encodeURIComponent(opportunityId)}`);
}

export function getProposal(id: string): Promise<ProposalDetailDto> {
  return apiGet(`/proposals/${id}`);
}

export function createProposal(payload: CreateProposalPayload): Promise<ProposalDetailDto> {
  return apiPost("/proposals", payload);
}

export function updateProposal(id: string, payload: UpdateProposalPayload): Promise<ProposalDetailDto> {
  return apiPatch(`/proposals/${id}`, payload);
}
