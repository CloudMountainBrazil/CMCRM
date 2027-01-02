import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState, type ReactNode } from "react";
import {
  Button,
  DistributionPieChart,
  EmptyState,
  Field,
  Input,
  MetricBarChart,
  MetricLineChart,
  PipelineFunnelChart,
  SectionCard,
  Select,
  SkeletonStack,
} from "./ui.js";
import {
  createReportDefinition,
  deleteReportDefinition,
  getReportDefinitionData,
  listReportDefinitions,
  previewReportDefinition,
  reportDimensionLabel,
  REPORT_CHART_TYPE_LABELS,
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
import { useCustomFieldDefinitions } from "../../shared/CustomFieldsSection.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/**
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3), Parte A — motor de
 * relatórios manual. SISTEMA SEPARADO da Análise de IA (`AiAnalysisPage.tsx`) — decisão real
 * já tomada na Fase 14 Tema 6, não revisitar sem novo pedido explícito. Usuário escolhe
 * métrica/dimensão/filtro/tipo de gráfico, visualiza antes de salvar (`preview`, sem
 * persistir), salva com nome e reabre depois (`getReportDefinitionData`, reexecução real —
 * nunca um snapshot congelado, sempre o dado vivo da organização no momento da reabertura).
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline
 * para os componentes de layout/formulário, e os 4 gráficos (`PipelineFunnelChart`/
 * `DistributionPieChart`/`MetricBarChart`/`MetricLineChart`) — tudo peça local em `./ui.tsx`,
 * sem o import do pacote compartilhado.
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
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[420px] font-sans text-xs">
          <thead>
            <tr className="border-b border-border bg-neutral-100">
              {data.table.columns.map((col) => (
                <th key={col} className="px-3 py-2 text-left type-th text-text-muted">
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
  const criar = useChaveDeCriacao();
  // CRM-AUD2: salvar e remover relatório exigem `business.write` (visualizar/abrir seguem em `reports.view`).
  const podeEscrever = usePodeEscrever();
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
  /**
   * CMCRM-F4-010 (achado da F4): `distributionByCustomField` (backend, F3) só agrega
   * `pipeline_value` por campo personalizado de Oportunidade — a tela nunca ofereceu essa
   * dimensão. `customFieldLabelById` alimenta `reportDimensionLabel` tanto no seletor quanto
   * na lista de relatórios já salvos (um relatório salvo pode ter `dimension: "custom:<id>"`).
   */
  const opportunityCustomFields = useCustomFieldDefinitions("opportunity");
  const customFieldLabelById = new Map(
    (opportunityCustomFields ?? []).map((definition) => [definition.id, definition.label]),
  );
  const dimensionOptions: { value: ReportDimension; label: string }[] = [
    ...compat.dimensions.map((d) => ({
      value: d as ReportDimension,
      label: reportDimensionLabel(d, customFieldLabelById),
    })),
    ...(metric === "pipeline_value"
      ? (opportunityCustomFields ?? []).map((definition) => ({
          value: `custom:${definition.id}` as ReportDimension,
          label: definition.label,
        }))
      : []),
  ];

  useEffect(() => {
    listReportDefinitions()
      .then(setDefinitions)
      .catch((err) => setListError(mensagemDeCarregamento(err, "os relatórios salvos")))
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
      const saved = await criar((chave) => createReportDefinition(buildDefinitionInput(), chave));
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

  function renderOpenedReportBody(defId: string): ReactNode {
    if (openedId !== defId) return null;
    if (openedLoading) return <SkeletonStack widths={["100%"]} />;
    if (openedData) return renderReportData(openedData);
    return null;
  }

  function renderSavedReportsBody(): ReactNode {
    if (listLoading) return <SkeletonStack widths={["40%", "60%"]} />;
    if (listError) return <InlineError message={listError} className="type-aux" />;
    if (definitions.length === 0) {
      return (
        <EmptyState
          title="Nenhum relatório salvo ainda"
          description="Monte um relatório acima e clique em “Salvar relatório” para reabri-lo aqui depois."
        />
      );
    }
    /*
     * doc 19 Fase 6: a superfície do item vira SectionCard, mas o <ul>/<li> FICA. Relatórios
     * salvos são uma lista de verdade — trocar a marcação por <section> tira a contagem que o
     * leitor de tela anuncia, e a report-definitions.spec.ts ancora em locator(li)
     * justamente porque é assim que a tela sempre se descreveu.
     */
    return (
      <ul className="flex flex-col gap-2">
        {definitions.map((def) => (
          <li key={def.id}>
            <SectionCard bodyClassName="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-sans text-xs font-medium text-text">{def.name}</p>
                  <p className="font-sans type-aux text-text-muted">
                    {REPORT_METRIC_LABELS[def.metric]}
                    {def.dimension
                      ? ` · ${reportDimensionLabel(def.dimension, customFieldLabelById)}`
                      : ""}{" "}
                    · {REPORT_CHART_TYPE_LABELS[def.chartType]}
                    {def.createdByName ? ` · criado por ${def.createdByName}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="px-2.5 py-1 type-button-sm"
                    onClick={() => void handleOpen(def.id)}
                  >
                    Abrir
                  </Button>
                  {podeEscrever ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="px-2.5 py-1 type-button-sm"
                      onClick={() => void handleDelete(def.id)}
                    >
                      Remover
                    </Button>
                  ) : null}
                </div>
              </div>
              {renderOpenedReportBody(def.id)}
            </SectionCard>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title="Montar relatório"
        headingLevel={3}
        bodyClassName="formulario flex flex-col gap-3"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Métrica" htmlFor="report-metric">
            <Select
              id="report-metric"
              value={metric}
              onValueChange={(value) => handleMetricChange(value as ReportMetric)}
              options={REPORT_METRICS.map((m) => ({ value: m, label: REPORT_METRIC_LABELS[m] }))}
            />
          </Field>
          {dimensionOptions.length > 1 ? (
            <Field label="Dimensão" htmlFor="report-dimension">
              <Select
                id="report-dimension"
                value={dimension}
                onValueChange={(value) => {
                  setDimension(value as ReportDimension);
                  setPreviewData(null);
                }}
                options={dimensionOptions}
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
              placeholder="Ex.: Taxa de vitória por vendedor"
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
        {formError ? <InlineError message={formError} /> : null}
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handlePreview()}
            disabled={previewLoading}
          >
            {previewLoading ? "Carregando…" : "Visualizar"}
          </Button>
          {podeEscrever ? (
            <Button type="button" onClick={() => void handleSave()} disabled={saving}>
              {saving ? "Salvando…" : "Salvar relatório"}
            </Button>
          ) : null}
        </div>
        {previewData ? <div className="mt-2">{renderReportData(previewData)}</div> : null}
      </SectionCard>

      <div className="flex flex-col gap-3">
        <h3 className="type-card-title text-text">Relatórios salvos</h3>
        {renderSavedReportsBody()}
      </div>
    </div>
  );
}
