import { apiDownload, apiGet, apiPatch, apiPost } from "./client.js";

// 'aguardando_aprovacao' (Fase 9, doc 10 §3): estado real entre 'rascunho' e 'enviada' quando
// algum item excede o limite de desconto da organização — nunca client-settable via
// `UpdateProposalPayload.status` (só `submitProposalForApproval`, módulo approvals, grava).
export type ProposalStatus =
  "rascunho" | "aguardando_aprovacao" | "enviada" | "aceita" | "recusada";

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
  /** Fase 9: desconto acima do limite explicitamente aprovado pelo módulo approvals (não relevante para itens dentro do limite). */
  discountApproved: boolean;
  /**
   * F4 do doc 16 (D23): o código com que o item veio do Pre-Sales. `productId` nulo com
   * `externalCode` presente é "veio com código e o catálogo do CRM não tem esse produto" — que é
   * diferente de "veio sem código", e é por isso que os dois campos existem.
   */
  externalCode: string | null;
  /**
   * CRM-ENT2: opcionais do item entregue pelo CMPCP. Nulos quando o envelope não os trouxe — e a
   * tela não desenha campo nulo. Optional no tipo porque propostas nascidas no CRM e respostas
   * antigas simplesmente não têm a chave.
   */
  partNumber?: string | null;
  manufacturer?: string | null;
  unit?: string | null;
  category?: string | null;
  specification?: string | null;
  /** 0–1, string do `numeric`. Indicador do time comercial; a tela NÃO o mostra ao cliente final. */
  confidence?: string | null;
  /** Imposto total em %, string do `numeric`. */
  taxPercent?: string | null;
  taxes?: ProposalItemTaxesDto | null;
  ibsCbs?: CbsIbsDto | null;
}

/** LOTE24: valores em moeda da proposta, como o CMPCP mandou. */
export interface CbsIbsDto {
  marca: "informativo" | "soma ao preco";
  cbs: number;
  ibs: number;
  ibs_uf?: number;
  ibs_mun?: number;
}

export interface ProposalItemTaxesDto {
  icms?: number;
  ipi?: number;
  ipi_value?: number;
  pis_cofins?: number;
  iss?: number;
  st?: boolean;
}

export interface ProposalListItemDto {
  id: string;
  opportunityId: string;
  version: number;
  status: ProposalStatus;
  currency: string;
  totalValue: string;
  /** R2-07: o que o CMPCP mandar; nulo quando não veio. */
  netTotalValue?: string | null;
  cbsValue?: string | null;
  /** LOTE24: CBS e IBS com a marca; nulo em proposta antiga ou de CMPCP antigo. */
  ibsCbs?: CbsIbsDto | null;
  ibsValue?: string | null;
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
  /** R2-07: proposta do CMPCP sem preço (só técnica, ou total zero sem item). */
  priceMissing?: boolean;
  /** CRM-ENT: o PDF entregue pelo Pre-Sales, quando já foi recebido (baixa por `GET /proposals/:id/document`). */
  documentFilename?: string | null;
  documentSizeBytes?: string | null;
  documentReceivedAt?: string | null;
  /** CRM-FINAL2 D1: versão do Pre-Sales (proposta entregue); nulo/ausente = nasceu no CRM. */
  presalesVersion?: number | null;
  /** CRM-FINAL2 D1: estado vivo no Pre-Sales (envelope + eventos); nulo/ausente = nasceu no CRM. */
  presalesEstado?: string | null;
  /** F4 do doc 16: 'crm' | 'presales'. Proposta do Pre-Sales não é editada nem reaprovada aqui (D24). */
  origin: "crm" | "presales";
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivada some de listagens por padrão. */
  archivedAt?: string | null;
  /** CRM-DISC: instante em que o Pre-Sales descartou este rascunho (`proposal_discarded`). `null`/ausente = vigente. */
  presalesDiscardedAt?: string | null;
}

/** F4 do doc 16 — de onde a proposta veio, quando veio do Pre-Sales. Null nas nascidas no CRM. */
export interface ProposalPresalesOriginDto {
  demandRef: string | null;
  presalesProposalId: string;
  presalesVersion: number;
  /** Os oito estados do contrato; `status` acima tem quatro e o mapa perde informação de propósito. */
  presalesStatus: string;
  proposalType: string | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  link: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  approvalMaxDiscountPercent: number | null;
  /** CRM-ENT: a aprovação de CADA etapa do fluxo do Pre-Sales (evento `proposal_step_approved`), em ordem. */
  approvals?: Array<{
    step: number | null;
    stepsTotal: number | null;
    approvedByName: string | null;
    /** CRM-FINAL2 D3: papel de quem aprovou a etapa, quando o Pre-Sales declarou. */
    approverRole?: string | null;
    approvedAt: string;
  }>;
  documentFilename: string | null;
  documentMimeType: string | null;
  documentSizeBytes: number | null;
  documentSha256: string | null;
  documentUploadedAt: string | null;
  /** Declarado no POST e ainda não recebido: o binário sobe separado do registro. */
  documentPendente: boolean;
  itemsMatched: number;
  itemsUnmatched: number;
  receivedAt: string;
  /** CRM-ENT2: `true` = preço unitário e total de linha já incluem imposto. Nulo = o envelope não disse. */
  taxIncluded?: boolean | null;
  deliveryDays?: number | null;
  commercialAssumptions?: string | null;
  exclusions?: string | null;
  /** 'pricing_sheet' | 'manual_table'. */
  bomSource?: string | null;
}

export interface ProposalDetailDto extends ProposalListItemDto {
  items: ProposalItemDto[];
  presales: ProposalPresalesOriginDto | null;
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
  // 'enviada'/'aguardando_aprovacao' fora deste tipo (Fase 9, doc 10 §3): só
  // `submitProposalForApproval` pode levar uma proposta a esses estados — o backend rejeita
  // 'enviada' aqui com 409 real mesmo que o tipo fosse contornado.
  status?: "rascunho" | "aceita" | "recusada";
  conditions?: string;
  validUntil?: string;
  responsibleUserId?: string;
  /** D-ARQUIVAR — `true` arquiva, `false` desarquiva (só org_admin); incondicional para proposta. */
  archived?: boolean;
}

/**
 * Propostas reais vinculadas a uma oportunidade (Fase 8, doc 10 §3, módulo `proposals`) —
 * evolução real da aba "Propostas" da Oportunidade 360 (antes um placeholder honesto,
 * `ModuleNotBuiltYet`, apontando para esta fase).
 */
export function listProposalsByOpportunity(opportunityId: string): Promise<ProposalListItemDto[]> {
  return apiGet(`/proposals?opportunityId=${encodeURIComponent(opportunityId)}`);
}

/** Lista global (sem `?opportunityId`): campos extras que só fazem sentido fora da aba de uma oportunidade específica. */
export interface ProposalGlobalListItemDto extends ProposalListItemDto {
  opportunityName: string;
  companyName: string;
}

/**
 * Lista GLOBAL de propostas da organização (decisão do dono, 11/10/2026: o menu
 * "Propostas" virou lista real em vez de "Not Found"), já recortada pelo escopo de perfil
 * do viewer no backend (ver `ProposalsService.listAll`).
 */
export function listAllProposals(includeArchived?: boolean): Promise<ProposalGlobalListItemDto[]> {
  const search = includeArchived ? "?includeArchived=true" : "";
  return apiGet(`/proposals${search}`);
}

export function getProposal(id: string): Promise<ProposalDetailDto> {
  return apiGet(`/proposals/${id}`);
}

export function createProposal(
  payload: CreateProposalPayload,
  chave?: string,
): Promise<ProposalDetailDto> {
  return apiPost("/proposals", payload, chave);
}

export function updateProposal(
  id: string,
  payload: UpdateProposalPayload,
): Promise<ProposalDetailDto> {
  return apiPatch(`/proposals/${id}`, payload);
}

/** CRM-RES-B (R2): arquivar proposta (gestão), em qualquer estado; só marca `archivedAt`. */
export function archiveProposal(id: string): Promise<ProposalDetailDto> {
  return apiPost(`/proposals/${id}/archive`, {});
}

/** CRM-L10: descarta a proposta LOCAL em rascunho (`POST /proposals/:id/discard`); os itens voltam a rascunho. */
export function discardProposal(id: string): Promise<ProposalDetailDto> {
  return apiPost(`/proposals/${id}/discard`, {});
}

/**
 * O PDF real recebido do Pre-Sales (achado do dono, 23/09/2026: o CMCRM guardava o arquivo e
 * nunca oferecia como baixá-lo). Mesmo padrão de `downloadCommunicationAttachment` — servido
 * pelo próprio CMCRM, não um link para o Pre-Sales.
 */
export function downloadProposalDocument(id: string): Promise<{ blob: Blob; fileName: string }> {
  return apiDownload(`/proposals/${id}/document`);
}
