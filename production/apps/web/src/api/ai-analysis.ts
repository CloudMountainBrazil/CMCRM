import { apiDelete, apiGet, apiPost } from "./client.js";

export type AiReportBlockType = "barra" | "linha" | "pizza" | "funil" | "tabela";

export interface AiReportSlice {
  key: string;
  label: string;
  value: number;
}

export interface AiReportSeries {
  key: string;
  label: string;
  points: { x: string; y: number }[];
}

export interface AiReportTable {
  columns: string[];
  rows: string[][];
}

export interface AiReportBlock {
  type: AiReportBlockType;
  title: string;
  slices?: AiReportSlice[];
  series?: AiReportSeries[];
  table?: AiReportTable;
}

export interface AiAnalysisRunDto {
  id: string;
  agentKey: string;
  status: string;
  output: { title?: string; summary: string; blocks: AiReportBlock[] } | null;
  evidence: string | null;
  confidence: string | null;
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface SavedAiAnalysisDto {
  id: string;
  name: string;
  prompt: string;
  summary: string;
  blocks: AiReportBlock[];
  evidence: string | null;
  confidence: string | null;
  aiRunId: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
}

/**
 * Cliente real de "Inteligência - Análise de IA" (doc 12 §3 Fase 19, Parte B). O chamador
 * dispara com `runAiAnalysis` e faz polling em `getAiAnalysisRun` até `status` sair de
 * `'em_execucao'` — mesmo padrão já usado por `account-intelligence.ts` (Fase 16).
 */
export function runAiAnalysis(prompt: string): Promise<{ runId: string }> {
  return apiPost("/ai-analysis/run", { prompt });
}

export function getAiAnalysisRun(runId: string): Promise<AiAnalysisRunDto> {
  return apiGet(`/ai-analysis/runs/${runId}`);
}

export function saveAiAnalysis(runId: string, name: string): Promise<SavedAiAnalysisDto> {
  return apiPost("/ai-analysis/saved", { runId, name });
}

export function listSavedAiAnalyses(): Promise<SavedAiAnalysisDto[]> {
  return apiGet("/ai-analysis/saved");
}

export function getSavedAiAnalysis(id: string): Promise<SavedAiAnalysisDto> {
  return apiGet(`/ai-analysis/saved/${id}`);
}

export function deleteSavedAiAnalysis(id: string): Promise<void> {
  return apiDelete(`/ai-analysis/saved/${id}`);
}
