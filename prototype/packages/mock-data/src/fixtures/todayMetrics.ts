import type { TodayMetrics } from "../types";

/*
 * KPIs de Meu Dia (Fase 6) — agregado pré-computado, mesmo padrão de
 * `aiBudget`/`syncStatus` (ver comentário de `types/entities.ts` sobre
 * `TodayMetrics`). Valores e pontos de sparkline replicam o wireframe de
 * referência (`design/app-shell-meu-dia-v1.html`, `.stat-spark polyline`).
 */
export const todayMetrics: TodayMetrics = {
  pipelineOwned: {
    value: 1_480_000,
    currency: "BRL",
    deltaPct: 12,
    trend: "positivo",
    sparkline: [16, 17, 14, 15, 11, 12, 7, 8],
  },
  avgResponseTimeHours: {
    value: 3.2,
    deltaPct: -18,
    trend: "positivo",
    sparkline: [4, 6, 9, 8, 12, 13, 17, 18],
  },
  aiRecommendationApprovalRate: {
    value: 86,
    deltaPts: 4,
    trend: "positivo",
    sparkline: [13, 12, 14, 10, 11, 8, 9, 6],
  },
  stakeholderCoverage: {
    coveredCount: 17,
    totalCount: 25,
  },
};
