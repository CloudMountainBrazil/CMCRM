import { apiGet } from "./client.js";

export type OpportunityRiskLevel = "alto" | "atencao" | "baixo";

export interface PipelineFunnelStageDto {
  key: string;
  label: string;
  count: number;
  value: number;
}

export interface DistributionSliceDto {
  key: string;
  label: string;
  value: number;
}

export interface PipelineOverviewDto {
  openPipelineValue: number;
  wonValue: number;
  riskyOpportunitiesCount: number;
  overdueTasksCount: number;
  companiesCount: number;
  openOpportunitiesCount: number;
  /** Funil de conversão do pipeline, cumulativo por estágio (doc 12 §3 Fase 9). */
  funnel: PipelineFunnelStageDto[];
  /**
   * 4 distribuições reais do pipeline aberto para `DistributionPieChart` (design-system,
   * doc 12 §3 Fase 10) — mesmo `openOpportunities` do backend, sem endpoint novo. Buckets sem
   * dado real (ex. `origin` nunca preenchido) caem em "Não informado"/"Sem equipe"/"Sem
   * responsável"/"Sem estágio", nunca somem silenciosamente.
   */
  distributionByStage: DistributionSliceDto[];
  distributionByOrigin: DistributionSliceDto[];
  distributionBySeller: DistributionSliceDto[];
  distributionByTeam: DistributionSliceDto[];
}

export interface PipelineRiskItemDto {
  id: string;
  name: string;
  /** `numeric` do Postgres volta como string — converta antes de formatar (mesmo achado de `opportunities/format.ts`). */
  value: string;
  companyId: string;
  companyName: string;
  ownerUserId: string | null;
  ownerName: string | null;
  riskLevel: OpportunityRiskLevel;
  reasons: string[];
}

export interface DataQualityOpportunityRef {
  id: string;
  name: string;
  companyName: string;
}

export interface DataQualityPersonRef {
  id: string;
  name: string;
}

export interface DataQualityLeadRef {
  id: string;
  contactName: string | null;
  channelHandle: string;
}

export interface DataQualityCompanyRef {
  id: string;
  name: string;
}

export interface DataQualityDto {
  opportunitiesWithoutNextAction: DataQualityOpportunityRef[];
  peopleWithoutPhone: DataQualityPersonRef[];
  ambiguousLeads: DataQualityLeadRef[];
  companiesWithoutGroup: DataQualityCompanyRef[];
}

/** Cliente real do módulo `analytics` (doc 10 §3 Fase 11) — só leitura, 3 agregados calculados ao vivo pelo backend, nunca fixture. */
export function getPipelineOverview(): Promise<PipelineOverviewDto> {
  return apiGet("/analytics/pipeline-overview");
}

export function getPipelineRisk(teamId?: string): Promise<PipelineRiskItemDto[]> {
  const qs = teamId ? `?teamId=${encodeURIComponent(teamId)}` : "";
  return apiGet(`/analytics/pipeline-risk${qs}`);
}

export function getDataQuality(): Promise<DataQualityDto> {
  return apiGet("/analytics/data-quality");
}

/** Fase 18 (doc 12 §3), Grupo 1 "Métricas de fechamento". */
export interface WinRateBucketDto {
  key: string;
  label: string;
  won: number;
  lost: number;
  winRate: number;
}

export interface LossReasonDto {
  reason: string;
  count: number;
}

export interface ClosingMetricsDto {
  wonCount: number;
  lostCount: number;
  winRate: number | null;
  avgCycleDaysWon: number | null;
  avgCycleDaysLost: number | null;
  winRateBySeller: WinRateBucketDto[];
  winRateByOrigin: WinRateBucketDto[];
  lossReasons: LossReasonDto[];
}

export function getClosingMetrics(
  periodStart?: string,
  periodEnd?: string,
): Promise<ClosingMetricsDto> {
  const params = new URLSearchParams();
  if (periodStart) params.set("periodStart", periodStart);
  if (periodEnd) params.set("periodEnd", periodEnd);
  const qs = params.toString();
  return apiGet(`/analytics/closing-metrics${qs ? `?${qs}` : ""}`);
}

/** Fase 18 (doc 12 §3), Grupo 3 "Atividade por vendedor". */
export interface SellerActivityDto {
  sellerId: string;
  sellerName: string;
  meetingsCount: number;
  tasksCompletedCount: number;
  communicationsCount: number;
}

export function getSellerActivity(
  periodStart?: string,
  periodEnd?: string,
): Promise<SellerActivityDto[]> {
  const params = new URLSearchParams();
  if (periodStart) params.set("periodStart", periodStart);
  if (periodEnd) params.set("periodEnd", periodEnd);
  const qs = params.toString();
  return apiGet(`/analytics/seller-activity${qs ? `?${qs}` : ""}`);
}

/** Fase 18 (doc 12 §3), Grupo 4 "Origem de lead → performance". */
export interface LeadOriginPerformanceDto {
  origin: string;
  leadsCount: number;
  convertedCount: number;
  wonCount: number;
  wonValue: number;
  conversionRate: number;
}

export function getLeadOriginPerformance(): Promise<LeadOriginPerformanceDto[]> {
  return apiGet("/analytics/lead-origin-performance");
}

/** Fase 18 (doc 12 §3), Grupo 2 "Metas e forecast". */
export interface ForecastDto {
  id: string;
  targetType: "vendedor" | "equipe";
  targetName: string;
  periodStart: string;
  periodEnd: string;
  amount: number;
  currency: string;
  openPipelineValue: number;
  weightedForecastValue: number;
  wonValue: number;
  coverageRatio: number | null;
  achievementRatio: number | null;
}

export function getForecast(): Promise<ForecastDto[]> {
  return apiGet("/analytics/forecast");
}
