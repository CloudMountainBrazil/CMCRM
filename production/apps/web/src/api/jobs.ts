import { apiGet } from "./client.js";

/** Fase 21 (doc 12 §3, Tema 8 Parte C) — rodapé real de jobs em execução. */
export interface ActiveBatchJobDto {
  id: string;
  kind: string;
  status: string;
  totalSteps: number;
  completedSteps: number;
  percent: number;
  detail: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface ActiveAiJobDto {
  id: string;
  agentKey: string;
  startedAt: string;
}

export interface ActiveJobsDto {
  batchJobs: ActiveBatchJobDto[];
  aiJobs: ActiveAiJobDto[];
}

export function listActiveJobs(): Promise<ActiveJobsDto> {
  return apiGet("/jobs/active");
}
