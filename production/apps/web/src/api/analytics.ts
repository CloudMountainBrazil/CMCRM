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
