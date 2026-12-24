/**
 * Catálogo real do motor de relatórios manual (doc 12 §3 Fase 19, Parte A). Cada `metric`
 * reaproveita uma agregação já real de `AnalyticsService` (Fase 18) — nenhum SELECT novo
 * direto nas tabelas donas, mesma disciplina já documentada em `analytics.service.ts`
 * ("chama o `list()`/agregado público de cada módulo dono"). `win_rate_trend` é a única
 * métrica nova de agregação (bucket mensal dentro do período informado, `report-definitions.
 * service.ts`) — as demais 5 só reorganizam dado que `AnalyticsService` já calcula.
 */
export const METRICS = [
  "pipeline_value",
  "win_rate",
  "sales_cycle_days",
  "seller_activity",
  "lead_origin_performance",
  "win_rate_trend",
] as const;
export type ReportMetric = (typeof METRICS)[number];

export const DIMENSIONS = [
  "estagio",
  "origem",
  "equipe",
  "vendedor",
  "vertical",
  "subvertical",
  "geral",
  "mensal",
] as const;
export type ReportDimension = (typeof DIMENSIONS)[number];

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Dimensão de campo
 * personalizado — `custom:<field_definition_id>`, mesma convenção de nome usada em
 * `automation-condition.ts` (apps/api/src/modules/automations) para o campo nativo/
 * personalizado de uma condição: os dois lugares do produto que precisam apontar "este campo
 * personalizado" usam o mesmo formato de string.
 *
 * Onda 2: só o TIPO/VALIDADOR vivia aqui (`isValidCustomFieldDimensionId`, mantido —
 * continua útil para quem já tem o conjunto de ids em mão e só precisa validar a FORMA).
 * **U-CRMB-22 FECHO (QA F3 sessão final, 09/11/2026)**: a dimensão foi LIGADA ao caminho
 * real — `CreateReportDefinitionDto` aceita `custom:<uuid>` (`IsReportDimension`),
 * `ReportDefinitionsService.validate()`/`execute()` roteiam para
 * `AnalyticsService.distributionByCustomField()`, que valida o id contra as definições
 * ATIVAS da organização da requisição via `CustomFieldValuesService.
 * loadActiveValueLabelsForEntities` (nunca interpola o id em SQL, recusa 400 em vez de
 * devolver distribuição vazia). Escopo: só a métrica `pipeline_value` — ver docstring de
 * `distributionByCustomField`.
 */
export const CUSTOM_FIELD_DIMENSION_PATTERN = /^custom:([0-9a-fA-F-]{36})$/;
export type CustomFieldReportDimension = `custom:${string}`;

export function isCustomFieldReportDimension(value: string): value is CustomFieldReportDimension {
  return CUSTOM_FIELD_DIMENSION_PATTERN.test(value);
}

export function parseCustomFieldReportDimensionId(value: string): string | null {
  const match = CUSTOM_FIELD_DIMENSION_PATTERN.exec(value);
  return match ? match[1]! : null;
}

/**
 * `organizationFieldIds` é o conjunto de `custom_field_definitions.id` REAIS da organização
 * (e da `entityType` da métrica, quando aplicável) — nunca uma lista estática. `value` que não
 * bate no padrão `custom:<uuid>` é tratado como dimensão nativa (`ReportDimension`), fora do
 * escopo desta função.
 */
export function isValidCustomFieldDimensionId(
  value: string,
  organizationFieldIds: ReadonlySet<string>,
): boolean {
  const id = parseCustomFieldReportDimensionId(value);
  return id !== null && organizationFieldIds.has(id);
}

export const CHART_TYPES = ["funil", "pizza", "barra", "linha", "tabela"] as const;
export type ReportChartType = (typeof CHART_TYPES)[number];

interface MetricCompat {
  dimensions: ReportDimension[];
  defaultDimension: ReportDimension;
  chartTypes: ReportChartType[];
  requiresPeriod: boolean;
}

/**
 * Combinações válidas — verificado em código (não só documentado), mesma disciplina de
 * `allowedActionTypes` (doc 12 §3 Fase 17): nunca confia só na UI para impedir uma
 * combinação sem sentido (ex. funil por vendedor, série mensal sem período).
 */
export const METRIC_COMPAT: Record<ReportMetric, MetricCompat> = {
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

export const METRIC_LABELS: Record<ReportMetric, string> = {
  pipeline_value: "Valor de pipeline aberto",
  win_rate: "Win rate",
  sales_cycle_days: "Ciclo de vendas médio (dias)",
  seller_activity: "Atividade por vendedor",
  lead_origin_performance: "Performance por origem de lead",
  win_rate_trend: "Win rate ao longo do tempo",
};

export interface ReportSlice {
  key: string;
  label: string;
  value: number;
}

export interface ReportSeriesPoint {
  x: string;
  y: number;
}

export interface ReportSeries {
  key: string;
  label: string;
  points: ReportSeriesPoint[];
}

export interface ReportTable {
  columns: string[];
  rows: (string | number)[][];
}

/**
 * Formato único devolvido por `ReportDefinitionsService.execute()` — a tela decide o que
 * renderizar a partir de `chartType` da definição, mas o payload sempre traz `table` junto
 * (mesmo gráfico escolhido, visão tabular alternativa sempre disponível, achado real ao
 * desenhar esta fase: todo relatório merece uma exportação/verificação em tabela).
 */
export interface ReportDataDto {
  chartType: ReportChartType;
  slices?: ReportSlice[];
  series?: ReportSeries[];
  table: ReportTable;
}
