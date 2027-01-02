import { apiGet, apiPatch, apiPost, apiDelete } from "./client.js";

export type PipelineStageType = "aberta" | "ganha" | "perdida";
export type PipelineStageTone = "success" | "danger" | null;

export interface PipelineStageDto {
  id: string;
  pipelineId: string;
  key: string;
  name: string;
  order: number;
  type: PipelineStageType;
  tone: PipelineStageTone;
  description: string | null;
  entryCriteria: string | null;
  exitTrigger: string | null;
  suggestedProbability: number | null;
  requiresNextAction: boolean;
  requiresExpectedCloseDate: boolean;
  isActive: boolean;
}

/** doc 14 Fase 5 escopo 2 (D19) — enum de código, ver o cabeçalho da migration 0052. */
export type DealType = "nova_venda" | "renovacao" | "expansao";

export const DEAL_TYPE_LABEL: Record<DealType, string> = {
  nova_venda: "Nova venda",
  renovacao: "Renovação",
  expansao: "Expansão",
};

export interface PipelineDto {
  id: string;
  name: string;
  isDefault: boolean;
  /** Tipo de negócio que este pipeline atende. `null` = não é destino automático de nada. */
  dealType: DealType | null;
  createdAt: string;
  stages: PipelineStageDto[];
}

/**
 * Pipelines reais (Fase 3, doc 10 §3, módulo `pipelines`) — leitura usada pelo Kanban de
 * Oportunidades (etapas do pipeline `isDefault`) e pela Oportunidade 360.
 *
 * Fase 22 (doc 12 §3/§6): métodos de escrita reais (`createPipeline`/`renamePipeline`/
 * `setDefaultPipeline`/`createStage`/`updateStage`/`reorderStage`/`setStageActive`) — todos
 * exigem `org_admin` no backend (`OrgAdminGuard`, mesmo padrão de `updateApprovalSettings`).
 * `AdminPipelinesPage` chama `listPipelines()` de novo após cada escrita bem-sucedida em vez
 * de reconciliar estado local a partir da resposta — mais simples e sem risco de o estado
 * local divergir do banco depois de uma reordenação (que afeta várias linhas de uma vez).
 */
export function listPipelines(): Promise<PipelineDto[]> {
  return apiGet("/pipelines");
}

export function createPipeline(
  payload: {
    name: string;
    dealType?: DealType;
  },
  chave?: string,
): Promise<PipelineDto> {
  return apiPost("/pipelines", payload, chave);
}

/**
 * Nome e/ou tipo de negócio (doc 14 Fase 5). `dealType: null` desliga o roteamento automático
 * para este pipeline sem apagá-lo. O backend recusa (409) atribuir um tipo já atendido por
 * outro pipeline — um tipo, um destino.
 */
export function renamePipeline(
  pipelineId: string,
  payload: { name?: string; dealType?: DealType | null },
): Promise<PipelineDto> {
  return apiPatch(`/pipelines/${pipelineId}`, payload);
}

export function setDefaultPipeline(pipelineId: string): Promise<PipelineDto> {
  return apiPatch(`/pipelines/${pipelineId}/default`, {});
}

export interface StageWritePayload {
  name?: string;
  type?: PipelineStageType;
  entryCriteria?: string;
  exitTrigger?: string;
  suggestedProbability?: number;
}

export function createStage(
  pipelineId: string,
  payload: StageWritePayload & { name: string },
  chave?: string,
): Promise<PipelineStageDto> {
  return apiPost(`/pipelines/${pipelineId}/stages`, payload, chave);
}

export function updateStage(
  stageId: string,
  payload: StageWritePayload,
): Promise<PipelineStageDto> {
  return apiPatch(`/pipelines/stages/${stageId}`, payload);
}

/** `order` é a posição 1-based desejada — o backend renumera as demais etapas do pipeline em volta. */
export function reorderStage(stageId: string, order: number): Promise<PipelineStageDto[]> {
  return apiPatch(`/pipelines/stages/${stageId}/order`, { order });
}

export function setStageActive(stageId: string, active: boolean): Promise<PipelineStageDto> {
  return apiPatch(`/pipelines/stages/${stageId}/active`, { active });
}

export function deletePipeline(pipelineId: string): Promise<void> {
  return apiDelete(`/pipelines/${pipelineId}`);
}

export function deleteStage(stageId: string): Promise<void> {
  return apiDelete(`/pipelines/stages/${stageId}`);
}
