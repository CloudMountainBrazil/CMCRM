import { apiGet, apiPost } from "./client.js";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o envio da oportunidade para a
 * fila de pré-vendas.
 *
 * Os campos da ficha são os de `ProjectSheet` da spec `16-contratos/presales-inbound.v1.yaml`, e
 * os nomes vêm de lá em `snake_case` de propósito: é o corpo que viaja para o outro produto, e
 * renomear no caminho criaria uma terceira grafia para os mesmos campos.
 */

export const MODOS_DE_ORIENTACAO = [
  "Vendor-neutral",
  "Preferred manufacturer",
  "Mandatory manufacturer",
  "Existing customer standard",
  "Free AI recommendation",
] as const;
export type ModoDeOrientacao = (typeof MODOS_DE_ORIENTACAO)[number];

export const ROTULO_DA_ORIENTACAO: Record<ModoDeOrientacao, string> = {
  "Vendor-neutral": "Neutro entre fabricantes",
  "Preferred manufacturer": "Fabricante preferencial",
  "Mandatory manufacturer": "Fabricante obrigatório",
  "Existing customer standard": "Padrão já usado pelo cliente",
  "Free AI recommendation": "Recomendação livre da IA",
};

export const IDIOMAS = ["Portuguese", "English", "Spanish"] as const;
export type IdiomaDaFicha = (typeof IDIOMAS)[number];

export interface ProjectSheetDto {
  title: string;
  vertical: string;
  description: string;
  deadline: string;
  proposal_validity_date: string;
  output_language?: IdiomaDaFicha;
  proposal_language?: IdiomaDaFicha;
  ai_orientation_mode: ModoDeOrientacao;
  ai_orientation_text?: string;
  procurement_modality?: string;
  procurement_subtype?: string;
}

export interface PresalesStatusDto {
  hasKey: boolean;
  keyHint: string | null;
  keyReceivedAt: string | null;
  keyRemovedAt: string | null;
  environment: string | null;
  presalesInstallationId: string | null;
  presalesCustomerId: string | null;
  presalesEnvironment: string | null;
  queueEnabled: boolean | null;
  verifiedAt: string | null;
  verifyError: string | null;
  crossEnvironment: boolean;
  baseUrlConfigured: boolean;
  integrado: boolean;
  motivo: string | null;
}

export interface DocumentoElegivelDto {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  status: string;
  extractedChars: number;
  enviavel: boolean;
  motivo: string | null;
}

export interface RascunhoDaFichaDto {
  sheet: Partial<ProjectSheetDto>;
  faltando: string[];
  documentos: DocumentoElegivelDto[];
  caracteresLidos: number;
  custoUsd: number | null;
  aviso: string | null;
}

export interface DemandaDocumentoDto {
  id: string;
  demandId: string;
  documentRef: string;
  filename: string;
  mimeType: string;
  sizeBytes: string | number;
  sha256: string;
  uploadStatus: "pendente" | "enviado" | "ja_existia" | "falhou";
  uploadError: string | null;
  uploadedAt: string | null;
}

export interface DemandaDto {
  id: string;
  demandRef: string;
  sequence: number;
  deliveryStatus: "pendente" | "entregando" | "entregue" | "falhou";
  deliveryError: string | null;
  deliveryAttempts: number;
  deliveredAt: string | null;
  remoteStatus: string | null;
  remoteAssignedTo: string | null;
  remoteAssignedAt: string | null;
  remoteProjectId: string | null;
  remoteReturnedReason: string | null;
  remoteDueAt: string | null;
  remoteStateAt: string | null;
  sheet: ProjectSheetDto;
  objective: string | null;
  sentAt: string;
  sentByName: string | null;
  documentos: DemandaDocumentoDto[];
}

export function getPresalesStatus(): Promise<PresalesStatusDto> {
  return apiGet<PresalesStatusDto>("/presales/status");
}

export function verifyPresalesPair(): Promise<PresalesStatusDto> {
  return apiPost<PresalesStatusDto>("/presales/verify");
}

export function draftPresalesSheet(opportunityId: string): Promise<RascunhoDaFichaDto> {
  return apiPost<RascunhoDaFichaDto>(`/presales/opportunities/${opportunityId}/sheet-draft`);
}

export function listPresalesDemands(opportunityId: string): Promise<DemandaDto[]> {
  return apiGet<DemandaDto[]>(`/presales/opportunities/${opportunityId}/demands`);
}

export function createPresalesDemand(
  opportunityId: string,
  body: {
    sheet: ProjectSheetDto;
    objective?: string;
    documentIds?: string[];
    marginPercent?: number;
  },
): Promise<{ id: string; demandRef: string; sequence: number; documentos: number }> {
  return apiPost(`/presales/opportunities/${opportunityId}/demands`, body);
}

export function retryPresalesDemand(demandId: string): Promise<{ ok: boolean }> {
  return apiPost(`/presales/demands/${demandId}/retry`);
}

export function reconcilePresalesDemand(
  demandId: string,
): Promise<{ ok: boolean; status: number; remoteStatus: string | null }> {
  return apiPost(`/presales/demands/${demandId}/reconcile`);
}

/** Rótulos do ciclo da Demanda do outro lado (`DemandState.status` da spec). */
export const ROTULO_DO_ESTADO_REMOTO: Record<string, string> = {
  queued: "Na fila, sem dono",
  assigned: "Assumida",
  in_analysis: "Em análise",
  returned: "Devolvida",
  cancelled: "Cancelada",
  completed: "Concluída",
};
