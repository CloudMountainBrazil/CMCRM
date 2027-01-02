import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";
import type { ProposalDetailDto } from "./proposals.js";

export interface OpportunityProductDto {
  id: string;
  opportunityId: string;
  /** Nulo quando o produto foi removido do catálogo depois do vínculo — a linha continua existindo. */
  productId: string | null;
  productCode: string | null;
  productName: string | null;
  productStatus: string | null;
  /** Vêm como string do backend (tipo `numeric` do Postgres) — converta antes de formatar. */
  quantity: string;
  estimatedPrice: string;
  notes: string | null;
  /** Não nulo depois de "Promover a Proposta" — a partir daí o item é histórico read-only. */
  promotedProposalId: string | null;
  promotedProposalVersion: number | null;
  promotedProposalStatus: string | null;
  promotedAt: string | null;
  createdByUserId: string | null;
  createdByUserName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOpportunityProductPayload {
  productId: string;
  quantity?: number;
  estimatedPrice?: number;
  notes?: string;
}

export type UpdateOpportunityProductPayload = Partial<
  Omit<CreateOpportunityProductPayload, "productId">
>;

/**
 * Vínculo produto↔oportunidade real (F3 do programa CMCRM, módulo `opportunity-products`) —
 * rascunho/pré-proposta informal, fora de uma Proposta real. `promote()` migra os itens de
 * rascunho para uma Proposta de verdade (`POST /proposals`, um clique) — depois disso o item
 * fica read-only aqui.
 */
export function listOpportunityProducts(opportunityId: string): Promise<OpportunityProductDto[]> {
  return apiGet(`/opportunity-products?opportunityId=${encodeURIComponent(opportunityId)}`);
}

export function createOpportunityProduct(
  opportunityId: string,
  payload: CreateOpportunityProductPayload,
  chave?: string,
): Promise<OpportunityProductDto> {
  return apiPost(
    `/opportunity-products?opportunityId=${encodeURIComponent(opportunityId)}`,
    payload,
    chave,
  );
}

export function updateOpportunityProduct(
  opportunityId: string,
  id: string,
  payload: UpdateOpportunityProductPayload,
): Promise<OpportunityProductDto> {
  return apiPatch(
    `/opportunity-products/${id}?opportunityId=${encodeURIComponent(opportunityId)}`,
    payload,
  );
}

export function removeOpportunityProduct(
  opportunityId: string,
  id: string,
): Promise<{ removed: true }> {
  return apiDelete(
    `/opportunity-products/${id}?opportunityId=${encodeURIComponent(opportunityId)}`,
  );
}

/** Devolve a Proposta real recém-criada (mesmo shape de `getProposal`/`createProposal`). */
export function promoteOpportunityProducts(
  opportunityId: string,
  chave?: string,
): Promise<{ id: string }> {
  return apiPost(
    `/opportunity-products/promote?opportunityId=${encodeURIComponent(opportunityId)}`,
    {},
    chave,
  );
}

/**
 * O BOM aprovado (C5) — a mesma Proposta que, pela D21, já decidiu o valor corrente da
 * oportunidade. `proposal: null` é um estado real ("nenhuma proposta aprovada ainda"), não
 * ausência de dado — a tela precisa dizer isso, não sumir.
 */
export function getApprovedBom(
  opportunityId: string,
): Promise<{ proposal: ProposalDetailDto | null }> {
  return apiGet(
    `/opportunity-products/approved-bom?opportunityId=${encodeURIComponent(opportunityId)}`,
  );
}
