import { apiDelete, apiGet, apiPost } from "./client.js";

export const REPORT_METRICS = [
  "pipeline_value",
  "win_rate",
  "sales_cycle_days",
  "seller_activity",
  "lead_origin_performance",
  "win_rate_trend",
] as const;
export type ReportMetric = (typeof REPORT_METRICS)[number];

export const REPORT_DIMENSIONS = [
  "estagio",
  "origem",
  "equipe",
  "vendedor",
  "vertical",
  "subvertical",
  "geral",
  "mensal",
] as const;
export type NativeReportDimension = (typeof REPORT_DIMENSIONS)[number];
/**
 * CMCRM-F4-010 (achado da F4): o backend já aceita `custom:<uuid>` como dimensão de
 * `pipeline_value` desde a F3 (`report-metrics.ts#CUSTOM_FIELD_DIMENSION_PATTERN`,
 * `AnalyticsService.distributionByCustomField`) — só a tela de Relatório manual nunca
 * ofereceu a opção. `ReportDimension` ganha a variante de template string para o tipo
 * acompanhar o que a API já aceitava; `NativeReportDimension` (as 6 fixas) continua sendo o
 * que `REPORT_METRIC_COMPAT`/`REPORT_DIMENSION_LABELS` indexam.
 */
export type ReportDimension = NativeReportDimension | `custom:${string}`;

export function isCustomFieldDimension(
  dimension: ReportDimension,
): dimension is `custom:${string}` {
  return dimension.startsWith("custom:");
}

export const REPORT_CHART_TYPES = ["funil", "pizza", "barra", "linha", "tabela"] as const;
export type ReportChartType = (typeof REPORT_CHART_TYPES)[number];

interface MetricCompat {
  dimensions: ReportDimension[];
  defaultDimension: ReportDimension;
  chartTypes: ReportChartType[];
  requiresPeriod: boolean;
}

/** Espelha `report-metrics.ts` (backend) — mesma disciplina de duplicação já usada por `agent-catalog.ts`/`activities.ts` entre processos, aqui entre frontend/backend (sem pacote de tipos compartilhado). */
export const REPORT_METRIC_COMPAT: Record<ReportMetric, MetricCompat> = {
  pipeline_value: {
    dimensions: ["estagio", "origem", "equipe", "vendedor", "vertical", "subvertical"],
    defaultDimension: "estagio",
    chartTypes: ["funil", "pizza", "barra", "tabela"],
    requiresPeriod: false,
  },
  win_rate: {
    dimensions: ["vendedor", "origem", "geral", "vertical", "subvertical"],
    defaultDimension: "geral",
    chartTypes: ["pizza", "barra", "tabela"],
    requiresPeriod: false,
  },
  sales_cycle_days: {
    dimensions: ["geral"],
    defaultDimension: "geral",
    chartTypes: ["barra", "tabela"],
    requiresPeriod: false,
  },
  seller_activity: {
    dimensions: ["vendedor"],
    defaultDimension: "vendedor",
    chartTypes: ["barra", "tabela"],
    requiresPeriod: false,
  },
  lead_origin_performance: {
    dimensions: ["origem"],
    defaultDimension: "origem",
    chartTypes: ["pizza", "barra", "tabela"],
    requiresPeriod: false,
  },
  win_rate_trend: {
    dimensions: ["mensal"],
    defaultDimension: "mensal",
    chartTypes: ["linha", "barra", "tabela"],
    requiresPeriod: true,
  },
};

export const REPORT_METRIC_LABELS: Record<ReportMetric, string> = {
  pipeline_value: "Valor de pipeline aberto",
  win_rate: "Taxa de vitória",
  sales_cycle_days: "Ciclo de vendas médio (dias)",
  seller_activity: "Atividade por vendedor",
  lead_origin_performance: "Performance por origem de lead",
  win_rate_trend: "Taxa de vitória ao longo do tempo",
};

export const REPORT_DIMENSION_LABELS: Record<NativeReportDimension, string> = {
  estagio: "Por etapa",
  origem: "Por origem",
  equipe: "Por equipe",
  vertical: "Por vertical",
  subvertical: "Por subvertical",
  vendedor: "Por vendedor",
  geral: "Geral",
  mensal: "Mensal",
};

/**
 * `custom:<uuid>` não tem rótulo estático (depende da definição da organização) — quem chama
 * passa o rótulo do campo (já carregado para montar o seletor) para o caso dinâmico; nos
 * nativos cai direto em `REPORT_DIMENSION_LABELS`.
 */
export function reportDimensionLabel(
  dimension: ReportDimension,
  customFieldLabelById: Map<string, string>,
): string {
  if (isCustomFieldDimension(dimension)) {
    return customFieldLabelById.get(dimension.slice("custom:".length)) ?? "Campo personalizado";
  }
  return REPORT_DIMENSION_LABELS[dimension];
}

export const REPORT_CHART_TYPE_LABELS: Record<ReportChartType, string> = {
  funil: "Funil",
  pizza: "Pizza",
  barra: "Barra",
  linha: "Linha",
  tabela: "Tabela",
};

export interface ReportDefinitionDto {
  id: string;
  name: string;
  metric: ReportMetric;
  dimension: ReportDimension | null;
  chartType: ReportChartType;
  periodStart: string | null;
  periodEnd: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface CreateReportDefinitionInput {
  name: string;
  metric: ReportMetric;
  dimension?: ReportDimension;
  chartType: ReportChartType;
  periodStart?: string;
  periodEnd?: string;
}

export interface ReportSliceDto {
  key: string;
  label: string;
  value: number;
}

export interface ReportSeriesDto {
  key: string;
  label: string;
  points: { x: string; y: number }[];
}

export interface ReportTableDto {
  columns: string[];
  rows: (string | number)[][];
}

export interface ReportDataDto {
  chartType: ReportChartType;
  slices?: ReportSliceDto[];
  series?: ReportSeriesDto[];
  table: ReportTableDto;
}

/** Cliente real do motor de relatórios manual (doc 12 §3 Fase 19, Parte A). */
export function listReportDefinitions(): Promise<ReportDefinitionDto[]> {
  return apiGet("/report-definitions");
}

export function createReportDefinition(
  input: CreateReportDefinitionInput,
  chave?: string,
): Promise<ReportDefinitionDto> {
  return apiPost("/report-definitions", input, chave);
}

export function previewReportDefinition(
  input: CreateReportDefinitionInput,
): Promise<ReportDataDto> {
  return apiPost("/report-definitions/preview", input);
}

export function getReportDefinitionData(id: string): Promise<ReportDataDto> {
  return apiGet(`/report-definitions/${id}/data`);
}

export function deleteReportDefinition(id: string): Promise<void> {
  return apiDelete(`/report-definitions/${id}`);
}
