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

// ═══════════════════════════════════════════════════════════════════════════════════════════
// Fase 6 do doc 14 (escopo 3 / D24) — galeria, sugestões do dado real, refino conversacional
// e agendamento. A execução em si continua sendo a mesma do agente `analise-ia`.
// ═══════════════════════════════════════════════════════════════════════════════════════════

export interface GalleryAnalysisDto {
  key: string;
  title: string;
  description: string;
  group: "funil" | "desempenho" | "qualidade" | "carteira";
  prompt: string;
  requiredTools: string[];
}

export interface AnalysisSuggestionDto {
  key: string;
  title: string;
  detail: string;
  direction: "alta" | "queda";
  changePct: number;
  currentValue: number;
  previousValue: number;
  prompt: string;
}

export interface AnalysisTurnDto {
  id: string;
  role: "user" | "assistant";
  content: string;
  output: { title?: string; summary?: string; blocks?: AiReportBlock[] } | null;
  aiRunId: string | null;
  createdAt: string;
}

export interface AnalysisThreadDto {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
  turns: AnalysisTurnDto[];
}

export interface AnalysisScheduleDto {
  id: string;
  name: string;
  prompt: string;
  cadence: "diaria" | "semanal" | "mensal";
  enabled: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastAiRunId: string | null;
  createdByName: string | null;
}

export function listAnalysisGallery(): Promise<GalleryAnalysisDto[]> {
  return apiGet("/ai-analysis/gallery");
}

export function listAnalysisSuggestions(): Promise<AnalysisSuggestionDto[]> {
  return apiGet("/ai-analysis/suggestions");
}

export function listAnalysisThreads(): Promise<
  Array<{ id: string; title: string | null; createdAt: string; updatedAt: string }>
> {
  return apiGet("/ai-analysis/threads");
}

export function askAnalysis(payload: {
  prompt: string;
  threadId?: string;
  title?: string;
}): Promise<{ threadId: string; runId: string }> {
  return apiPost("/ai-analysis/threads/ask", payload);
}

export function getAnalysisThread(threadId: string): Promise<AnalysisThreadDto> {
  return apiGet(`/ai-analysis/threads/${threadId}`);
}

export function consolidateAnalysisTurn(
  threadId: string,
  runId: string,
): Promise<{ status: string; consolidated: boolean }> {
  return apiGet(`/ai-analysis/threads/${threadId}/runs/${runId}`);
}

export function deleteAnalysisThread(threadId: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/ai-analysis/threads/${threadId}`);
}

export function listAnalysisSchedules(): Promise<AnalysisScheduleDto[]> {
  return apiGet("/ai-analysis/schedules");
}

export function createAnalysisSchedule(payload: {
  name: string;
  prompt: string;
  cadence: string;
}): Promise<{ id: string; name: string; cadence: string; nextRunAt: string }> {
  return apiPost("/ai-analysis/schedules", payload);
}

export function toggleAnalysisSchedule(
  id: string,
  enabled: boolean,
): Promise<{ id: string; enabled: boolean }> {
  return apiPost(`/ai-analysis/schedules/${id}/toggle`, { enabled });
}

export function deleteAnalysisSchedule(id: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/ai-analysis/schedules/${id}`);
}
