import { useEffect, useState } from "react";
import {
  Button,
  DistributionPieChart,
  EmptyState,
  Field,
  Input,
  MetricBarChart,
  MetricLineChart,
  PipelineFunnelChart,
  Select,
  SkeletonStack,
} from "design-system";
import {
  createReportDefinition,
  deleteReportDefinition,
  getReportDefinitionData,
  listReportDefinitions,
  previewReportDefinition,
  REPORT_CHART_TYPE_LABELS,
  REPORT_DIMENSION_LABELS,
  REPORT_METRIC_COMPAT,
  REPORT_METRIC_LABELS,
  REPORT_METRICS,
  type ReportChartType,
  type ReportDataDto,
  type ReportDefinitionDto,
  type ReportDimension,
  type ReportMetric,
} from "../../api/report-definitions.js";
import { ApiError } from "../../api/client.js";

/**
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3), Parte A — motor de
 * relatórios manual. SISTEMA SEPARADO da Análise de IA (`AiAnalysisPage.tsx`) — decisão real
 * já tomada na Fase 14 Tema 6, não revisitar sem novo pedido explícito. Usuário escolhe
 * métrica/dimensão/filtro/tipo de gráfico, visualiza antes de salvar (`preview`, sem
 * persistir), salva com nome e reabre depois (`getReportDefinitionData`, reexecução real —
 * nunca um snapshot congelado, sempre o dado vivo da organização no momento da reabertura).
 */
function renderReportData(data: ReportDataDto) {
  return (
    <div className="flex flex-col gap-3">
      {data.chartType === "funil" && data.slices ? (
        <PipelineFunnelChart stages={data.slices} />
      ) : null}
      {data.chartType === "pizza" && data.slices ? (
        <DistributionPieChart slices={data.slices} />
      ) : null}
      {data.chartType === "barra" ? (
        <MetricBarChart slices={data.slices} series={data.series} />
      ) : null}
      {data.chartType === "linha" && data.series ? <MetricLineChart series={data.series} /> : null}
      <div className="overflow-x-auto rounded-ds border border-border">
        <table className="w-full min-w-[420px] font-sans text-xs">
          <thead>
            <tr className="border-b border-border bg-neutral-100">
              {data.table.columns.map((col) => (
                <th key={col} className="px-3 py-2 text-left font-semibold text-text-muted">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.table.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-border last:border-0">
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="px-3 py-2 text-text">
                    {String(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ManualReportsPanel() {
  const [definitions, setDefinitions] = useState<ReportDefinitionDto[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [metric, setMetric] = useState<ReportMetric>("pipeline_value");
  const [dimension, setDimension] = useState<ReportDimension>(
    REPORT_METRIC_COMPAT.pipeline_value.defaultDimension,
  );
  const [chartType, setChartType] = useState<ReportChartType>(
    REPORT_METRIC_COMPAT.pipeline_value.chartTypes[0]!,
  );
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");

  const [previewData, setPreviewData] = useState<ReportDataDto | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [openedId, setOpenedId] = useState<string | null>(null);
  const [openedData, setOpenedData] = useState<ReportDataDto | null>(null);
  const [openedLoading, setOpenedLoading] = useState(false);

  const compat = REPORT_METRIC_COMPAT[metric];

  useEffect(() => {
    listReportDefinitions()
      .then(setDefinitions)
      .catch((err) =>
        setListError(
          err instanceof ApiError ? err.message : "Não foi possível carregar os relatórios salvos.",
        ),
      )
      .finally(() => setListLoading(false));
  }, []);

  function handleMetricChange(next: ReportMetric) {
    setMetric(next);
    const nextCompat = REPORT_METRIC_COMPAT[next];
    setDimension(nextCompat.defaultDimension);
    setChartType(nextCompat.chartTypes[0]!);
    setPreviewData(null);
  }

  function buildDefinitionInput() {
    return {
      name,
      metric,
      dimension,
      chartType,
      periodStart: periodStart || undefined,
      periodEnd: periodEnd || undefined,
    };
  }

  async function handlePreview() {
    setFormError(null);
    if (compat.requiresPeriod && (!periodStart || !periodEnd)) {
      setFormError("esta métrica exige período (início e fim).");
      return;
    }
    setPreviewLoading(true);
    try {
      const data = await previewReportDefinition(buildDefinitionInput());
      setPreviewData(data);
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : "Não foi possível visualizar o relatório.",
      );
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleSave() {
    setFormError(null);
    if (!name.trim()) {
      setFormError("dê um nome ao relatório antes de salvar.");
      return;
    }
    if (compat.requiresPeriod && (!periodStart || !periodEnd)) {
      setFormError("esta métrica exige período (início e fim).");
      return;
    }
    setSaving(true);
    try {
      const saved = await createReportDefinition(buildDefinitionInput());
      setDefinitions((prev) => [saved, ...prev]);
      setOpenedId(saved.id);
      setOpenedData(previewData);
      setName("");
      setPreviewData(null);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Não foi possível salvar o relatório.");
    } finally {
      setSaving(false);
    }
  }

  async function handleOpen(id: string) {
    setOpenedId(id);
    setOpenedLoading(true);
    setOpenedData(null);
    try {
      const data = await getReportDefinitionData(id);
      setOpenedData(data);
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : "Não foi possível reabrir o relatório.");
    } finally {
      setOpenedLoading(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteReportDefinition(id);
      setDefinitions((prev) => prev.filter((d) => d.id !== id));
      if (openedId === id) {
        setOpenedId(null);
        setOpenedData(null);
      }
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : "Não foi possível remover o relatório.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <h3 className="font-sans text-sm font-semibold text-text">Montar relatório</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Métrica" htmlFor="report-metric">
            <Select
              id="report-metric"
              value={metric}
              onValueChange={(value) => handleMetricChange(value as ReportMetric)}
              options={REPORT_METRICS.map((m) => ({ value: m, label: REPORT_METRIC_LABELS[m] }))}
            />
          </Field>
          {compat.dimensions.length > 1 ? (
            <Field label="Dimensão" htmlFor="report-dimension">
              <Select
                id="report-dimension"
                value={dimension}
                onValueChange={(value) => {
                  setDimension(value as ReportDimension);
                  setPreviewData(null);
                }}
                options={compat.dimensions.map((d) => ({
                  value: d,
                  label: REPORT_DIMENSION_LABELS[d],
                }))}
              />
            </Field>
          ) : null}
          <Field label="Tipo de gráfico" htmlFor="report-chart-type">
            <Select
              id="report-chart-type"
              value={chartType}
              onValueChange={(value) => {
                setChartType(value as ReportChartType);
                setPreviewData(null);
              }}
              options={compat.chartTypes.map((c) => ({
                value: c,
                label: REPORT_CHART_TYPE_LABELS[c],
              }))}
            />
          </Field>
          <Field label="Nome do relatório" htmlFor="report-name">
            <Input
              id="report-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Win rate por vendedor"
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={`Início do período${compat.requiresPeriod ? "" : " (opcional)"}`}
            htmlFor="report-period-start"
          >
            <Input
              id="report-period-start"
              type="date"
              value={periodStart}
              onChange={(e) => {
                setPeriodStart(e.target.value);
                setPreviewData(null);
              }}
            />
          </Field>
          <Field
            label={`Fim do período${compat.requiresPeriod ? "" : " (opcional)"}`}
            htmlFor="report-period-end"
          >
            <Input
              id="report-period-end"
              type="date"
              value={periodEnd}
              onChange={(e) => {
                setPeriodEnd(e.target.value);
                setPreviewData(null);
              }}
            />
          </Field>
        </div>
        {formError ? <p className="font-sans text-[12px] text-danger">{formError}</p> : null}
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handlePreview()}
            disabled={previewLoading}
          >
            {previewLoading ? "Carregando…" : "Visualizar"}
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "Salvando…" : "Salvar relatório"}
          </Button>
        </div>
        {previewData ? <div className="mt-2">{renderReportData(previewData)}</div> : null}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="font-sans text-sm font-semibold text-text">Relatórios salvos</h3>
        {listLoading ? (
          <SkeletonStack widths={["40%", "60%"]} />
        ) : listError ? (
          <p className="font-sans text-xs text-danger">{listError}</p>
        ) : definitions.length === 0 ? (
          <EmptyState
            title="Nenhum relatório salvo ainda"
            description="Monte um relatório acima e clique em “Salvar relatório” para reabri-lo aqui depois."
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {definitions.map((def) => (
              <li
                key={def.id}
                className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-sans text-[13px] font-medium text-text">{def.name}</p>
                    <p className="font-sans text-[11px] text-text-muted">
                      {REPORT_METRIC_LABELS[def.metric]}
                      {def.dimension ? ` · ${REPORT_DIMENSION_LABELS[def.dimension]}` : ""} ·{" "}
                      {REPORT_CHART_TYPE_LABELS[def.chartType]}
                      {def.createdByName ? ` · criado por ${def.createdByName}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void handleOpen(def.id)}
                    >
                      Abrir
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void handleDelete(def.id)}
                    >
                      Remover
                    </Button>
                  </div>
                </div>
                {openedId === def.id ? (
                  openedLoading ? (
                    <SkeletonStack widths={["100%"]} />
                  ) : openedData ? (
                    renderReportData(openedData)
                  ) : null
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
