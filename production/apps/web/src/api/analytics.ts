import { apiGet, apiPost } from "./client.js";
import type { CountTrendDto } from "./trends.js";

export type OpportunityRiskLevel = "alto" | "atencao" | "baixo";

export interface PipelineFunnelStageDto {
  stageId: string;
  key: string;
  label: string;
  count: number;
  value: number;
  valueByCurrency?: Record<string, number>;
}

export interface DistributionSliceDto {
  key: string;
  label: string;
  value: number;
}

export interface PipelineOverviewDto {
  openPipelineValue: number;
  openPipelineValueByCurrency?: Record<string, number>;
  wonValue: number;
  wonValueByCurrency?: Record<string, number>;
  riskyOpportunitiesCount: number;
  overdueTasksCount: number;
  companiesCount: number;
  openOpportunitiesCount: number;
  /** Nome do funil do gráfico, só quando a organização tem mais de um. */
  funnelPipelineName?: string | null;
  /** Funil por etapa atual do funil padrão, sem a etapa de perda (R4-3-010). */
  funnel: PipelineFunnelStageDto[];
  /**
   * 4 distribuições reais do pipeline aberto para `DistributionPieChart` (design-system,
   * doc 12 §3 Fase 10) — mesmo `openOpportunities` do backend, sem endpoint novo. Buckets sem
   * dado real (ex. `origin` nunca preenchido) caem em "Não informado"/"Sem equipe"/"Sem
   * responsável"/"Sem etapa", nunca somem silenciosamente.
   */
  distributionByStage: DistributionSliceDto[];
  distributionByOrigin: DistributionSliceDto[];
  distributionBySeller: DistributionSliceDto[];
  distributionByTeam: DistributionSliceDto[];
  distributionByVertical?: DistributionSliceDto[];
  distributionBySubvertical?: DistributionSliceDto[];
}

export type RiskSeverity = "critico" | "alto" | "medio" | "baixo";

export interface RiskFactorDto {
  key: string;
  label: string;
  weight: number;
}

export interface PipelineRiskItemDto {
  id: string;
  name: string;
  /** Doc 14 Fase 5: o backend passou a devolver number (já convertido de `numeric`). */
  value: number;
  currency?: string;
  companyId: string;
  companyName: string;
  stageName: string;
  ownerUserId: string | null;
  ownerName: string | null;
  expectedCloseDate: string | null;
  /** Dias parada na etapa atual, do histórico real de transições. `null` = sem histórico. */
  daysInStage: number | null;
  severity: RiskSeverity;
  score: number;
  factors: RiskFactorDto[];
  riskLevel: OpportunityRiskLevel;
  reasons: string[];
}

export interface PipelineRiskDto {
  items: PipelineRiskItemDto[];
  totalValueAtRisk: number;
  totalValueAtRiskByCurrency?: Record<string, number>;
  valueAtRiskBySeverity: Record<string, number>;
  countsBySeverity: Record<string, number>;
  historyAvailable: boolean;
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
  /** doc 14 Fase 5: agrupado por tipo de problema, com severidade e impacto. */
  groups: QualityIssueGroupDto[];
  totalIssues: number;
  totalFinancialImpact: number;
  /** Valor real sem dupla contagem: cada oportunidade uma vez só. */
  distinctOpportunityImpact: number;
  countsBySeverity: Record<string, number>;
  opportunitiesWithoutNextAction: DataQualityOpportunityRef[];
  peopleWithoutPhone: DataQualityPersonRef[];
  ambiguousLeads: DataQualityLeadRef[];
  companiesWithoutGroup: DataQualityCompanyRef[];
}

/** Cliente real do módulo `analytics` (doc 10 §3 Fase 11) — só leitura, 3 agregados calculados ao vivo pelo backend, nunca fixture. */
export function getPipelineOverview(): Promise<PipelineOverviewDto> {
  return apiGet("/analytics/pipeline-overview");
}

export function getPipelineRisk(teamId?: string, severity?: string): Promise<PipelineRiskDto> {
  const params = new URLSearchParams();
  if (teamId) params.set("teamId", teamId);
  if (severity) params.set("severity", severity);
  const qs = params.toString();
  const suffix = qs ? `?${qs}` : "";
  return apiGet(`/analytics/pipeline-risk${suffix}`);
}

export function getDataQuality(kind?: string): Promise<DataQualityDto> {
  const qs = kind ? `?kind=${encodeURIComponent(kind)}` : "";
  return apiGet(`/analytics/data-quality${qs}`);
}

/** doc 14 Fase 5 escopo 5 — visão enriquecida da aba "Qualidade dos dados". */
export interface QualityIssueItemDto {
  kind: string;
  entityId: string;
  entityLabel: string;
  contextLabel: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  severity: RiskSeverity;
  financialImpact: number | null;
}

export interface QualityIssueGroupDto {
  kind: string;
  label: string;
  description: string;
  severity: RiskSeverity;
  bulkAction: "criar_tarefa" | "atribuir_responsavel" | null;
  entity: "opportunity" | "person" | "lead" | "company";
  count: number;
  financialImpact: number;
  items: QualityIssueItemDto[];
}

export interface HealthTrendPointDto {
  capturedOn: string;
  metrics: {
    opportunitiesOpen: number;
    opportunitiesOpenValue: number;
    opportunitiesWithoutNextAction: number;
    opportunitiesWithoutNextActionValue: number;
    opportunitiesWithRisks1: number;
    opportunitiesWithRisks2Plus: number;
    opportunitiesWithoutCloseDate: number;
    opportunitiesStale14d: number;
    peopleTotal: number;
    peopleWithoutPhone: number;
    leadsAmbiguous: number;
    companiesTotal: number;
    companiesWithoutGroup: number;
    companiesIrregular: number;
  };
}

export interface HealthTrendDto {
  available: boolean;
  points: HealthTrendPointDto[];
  note: string | null;
}

export function getHealthTrend(days?: number): Promise<HealthTrendDto> {
  const suffix = days ? `?days=${days}` : "";
  return apiGet(`/analytics/health-trend${suffix}`);
}

export interface BulkActionInput {
  action: "criar_tarefa" | "atribuir_responsavel";
  entity: "opportunity" | "company";
  entityIds: string[];
  assigneeUserId?: string;
  taskTitle?: string;
  dueAt?: string;
}

export interface BulkActionResultDto {
  requested: number;
  succeeded: number;
  failed: number;
  results: Array<{ entityId: string; ok: boolean; error?: string }>;
}

export function runBulkAction(input: BulkActionInput): Promise<BulkActionResultDto> {
  return apiPost("/analytics/bulk-action", input);
}

/** doc 14 Fase 5 escopo 1 — visão gerencial de Pipeline. */
export interface StageDurationDto {
  stageId: string;
  stageName: string;
  stageOrder: number;
  stageType: string;
  pipelineId: string;
  entries: number;
  sampleSize: number;
  avgDaysCompleted: number | null;
  currentCount: number;
  avgDaysCurrent: number | null;
  currentValue: number;
  advancedCount: number;
  conversionRate: number | null;
  lostCount: number;
}

export interface StageAnalyticsDto {
  stages: StageDurationDto[];
  historySince: string | null;
  transitionsCount: number;
  historyDays: number | null;
  bottleneck: { stageId: string; stageName: string; reason: string } | null;
  /**
   * Dias de espera a partir dos quais a API já trata a oportunidade como parada — o mesmo
   * número que filtra "Negócios parados" e que alimenta o selo de risco. Vem do servidor de
   * propósito: uma cópia aqui viraria um limite desenhado no gráfico diferente do limite que
   * decide quem entra na lista logo abaixo dele.
   */
  staleStageDays: number;
}

export interface PipelineManagementDto {
  /** `true` quando a lista base bateu no teto de 500 — a tela avisa em vez de mentir. */
  truncated: boolean;
  truncationNote: string | null;
  funnel?: PipelineFunnelStageDto[];
  funnelPipelineName?: string | null;
  pipelines: Array<{ id: string; name: string; dealType: string | null; isDefault: boolean }>;
  appliedFilters: { pipelineId: string | null; dealType: string | null };
  openCount: number;
  openValue: number;
  openValueByCurrency?: Record<string, number>;
  weightedForecastValue: number;
  weightedForecastValueByCurrency?: Record<string, number>;
  opportunitiesWithoutProbability: number;
  /**
   * doc 21 Fase 2 — o comparativo dos quatro cartões da faixa.
   *
   * `available: false` quando há filtro de pipeline/tipo de negócio (a série diária é da
   * organização inteira, sem recorte — comparar um recorte filtrado com ela mediria a
   * diferença de base, não a variação no tempo), quando o perfil tem recorte, ou quando ainda
   * não há histórico. `note` diz qual dos três é o caso.
   */
  trends: {
    openCount: CountTrendDto;
    openValue: CountTrendDto;
    weightedForecastValue: CountTrendDto;
    /** MENOR é melhor: cair significa menos negócios entrando na previsão com peso zero. */
    opportunitiesWithoutProbability: CountTrendDto;
    available: boolean;
    note: string | null;
  };
  forecastByMonth: Array<{ month: string; value: number; weighted: number; count: number }>;
  stageAnalytics: StageAnalyticsDto;
  pipelineComparison: Array<{
    pipelineId: string;
    pipelineName: string;
    dealType: string | null;
    isDefault: boolean;
    openCount: number;
    openValue: number;
    openValueByCurrency?: Record<string, number>;
    wonCount: number;
    wonValue: number;
    wonValueByCurrency?: Record<string, number>;
    winRate: number | null;
  }>;
  sellerComparison: Array<{
    sellerId: string;
    sellerName: string;
    openCount: number;
    openValue: number;
    openValueByCurrency?: Record<string, number>;
    weighted: number;
    stalled: number;
    wonCount: number;
  }>;
  stalledOpportunities: Array<{
    id: string;
    name: string;
    companyName: string;
    stageName: string;
    ownerName: string | null;
    value: number;
    currency?: string;
    daysInStage: number | null;
  }>;
}

export function getPipelineManagement(filters?: {
  pipelineId?: string;
  dealType?: string;
}): Promise<PipelineManagementDto> {
  const params = new URLSearchParams();
  if (filters?.pipelineId) params.set("pipelineId", filters.pipelineId);
  if (filters?.dealType) params.set("dealType", filters.dealType);
  const qs = params.toString();
  const suffix = qs ? `?${qs}` : "";
  return apiGet(`/analytics/pipeline-management${suffix}`);
}

export interface MetricDefinitionDto {
  key: string;
  label: string;
  group: "resultado" | "atividade" | "pipeline" | "qualidade";
  unit: "BRL" | "count" | "percent" | "days" | "hours";
  direction: "maior_melhor" | "menor_melhor";
  additive: boolean;
  sourceNote: string;
}

export function getMetricCatalog(): Promise<MetricDefinitionDto[]> {
  return apiGet("/analytics/metric-catalog");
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
  return apiGet(`/analytics/closing-metrics${qs ? "?" + qs : ""}`);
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
  return apiGet(`/analytics/seller-activity${qs ? "?" + qs : ""}`);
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
/**
 * doc 14 Fase 5 escopo 4: `forecast` deixou de ser só receita. Cada linha é o progresso real
 * de uma meta, na unidade e na DIREÇÃO da métrica dela.
 */
export interface ForecastDto {
  id: string;
  targetType: "vendedor" | "equipe" | "organizacao";
  targetName: string;
  label: string | null;
  metricKey: string;
  metricLabel: string;
  metricGroup: "resultado" | "atividade" | "pipeline" | "qualidade" | null;
  unit: string;
  direction: "maior_melhor" | "menor_melhor";
  source: "lider" | "pessoal";
  /** Dono da meta pessoal (só ele a remove); `null` em meta de liderança ou servidor antigo. */
  ownerUserId?: string | null;
  parentTargetId: string | null;
  periodStart: string;
  periodEnd: string;
  targetValue: number;
  currency: string;
  actualValue: number | null;
  attainmentRatio: number | null;
  status: "sem_dado" | "atingida" | "no_caminho" | "em_risco" | "nao_iniciada";
  isSnapshot: boolean;
  sourceNote: string | null;
  childrenCount: number;
  allocatedToChildren: number | null;
  unallocated: number | null;
  overAllocated: boolean;
  additive: boolean;
  openPipelineValue: number;
  weightedForecastValue: number;
}

export function getForecast(): Promise<ForecastDto[]> {
  return apiGet("/analytics/forecast");
}
