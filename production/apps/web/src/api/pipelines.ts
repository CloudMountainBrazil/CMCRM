import { apiGet } from "./client.js";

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
}

export interface PipelineDto {
  id: string;
  name: string;
  isDefault: boolean;
  createdAt: string;
  stages: PipelineStageDto[];
}

/**
 * Pipelines reais (Fase 3, doc 10 §3, módulo `pipelines`) — só `JwtAuthGuard`, sem guard
 * de escrita (CRUD de pipeline continua fora de escopo nesta fase, `AdminPipelinesPage`
 * segue mock). Usado aqui só para ler etapas reais (colunas do Kanban + campos
 * obrigatórios por etapa via `requiresNextAction`/`requiresExpectedCloseDate`).
 */
export function listPipelines(): Promise<PipelineDto[]> {
  return apiGet("/pipelines");
}
