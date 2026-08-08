import { apiGet } from "./client.js";

export interface TodayTrendMetric {
  value: number;
  deltaPct?: number;
  deltaPts?: number;
  trend: "positivo" | "negativo";
  sparkline: number[];
}

export interface TodayMetricsDto {
  pipelineOwned: TodayTrendMetric & { currency: "BRL" };
  avgResponseTimeHours: TodayTrendMetric;
  aiRecommendationApprovalRate: TodayTrendMetric;
  stakeholderCoverage: { coveredCount: number; totalCount: number };
  generatedAt: string;
}

export interface TodayRecommendationDto {
  approvalId: string;
  itemId: string;
  title: string;
  reason: string | null;
  agentKey: string | null;
  confidence: number | null;
  actionLabel: string;
  relatedOpportunityId: string | null;
  relatedOpportunityName: string | null;
  relatedLeadId: string | null;
  relatedLeadName: string | null;
  createdAt: string;
}

/** 4 KPIs reais de Meu Dia (doc 12 §3 Fase 2) — calculados ao vivo, nenhum valor fixo. */
export function getTodayMetrics(): Promise<TodayMetricsDto> {
  return apiGet("/today/metrics");
}

/** Fila real de recomendações de IA pendentes (categoria 'ia' de `approvals`, doc 12 §3 Fase 2). */
export function getTodayRecommendations(): Promise<TodayRecommendationDto[]> {
  return apiGet("/today/recommendations");
}
