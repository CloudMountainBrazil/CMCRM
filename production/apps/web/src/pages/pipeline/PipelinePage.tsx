import { InlineError } from "../../shared/InlineError.js";
import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  type BadgeVariant,
  BarChart,
  Button,
  DataTable,
  EmptyState,
  Select,
  SkeletonStack,
  StatTile,
} from "design-system";
import {
  getPipelineManagement,
  type PipelineManagementDto,
  type StageDurationDto,
} from "../../api/analytics.js";
import { ApiError } from "../../api/client.js";
import { getAiRun, runAgent, type AiRunDto } from "../../api/ai.js";
import { DEAL_TYPE_LABEL, type DealType } from "../../api/pipelines.js";
import { formatCurrencyBRL } from "../opportunities/format.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatPercentFromRatio } from "../../shared/number.js";

/**
 * **Pipeline** — visão gerencial (doc 14 §2 Fase 5 escopo 1, decisão D18).
 *
 * Até esta fase, "Pipeline" e "Oportunidades" eram dois itens de menu para a MESMA tela
 * (`nav.ts` apontava os dois para `/app/opportunities`). Esta página é o que justifica a
 * separação: previsão de fechamento, conversão etapa a etapa, gargalo com tempo médio real e
 * comparação entre pipelines e entre vendedores. **Sem arrastar card** — mover negócio
 * continua sendo assunto da tela de Oportunidades, e é essa fronteira que dá sentido aos dois
 * itens existirem.
 *
 * Tudo o que aparece aqui é calculado no banco (doc 14 §1.2 princípio 4: determinístico antes
 * de LLM). O bloco de IA é opcional, roda sob pedido e comenta **estes** números — nunca
 * substitui nem recalcula nenhum deles.
 */

const NUMBER_FORMAT = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function formatDays(value: number | null): string {
  if (value === null) return "—";
  return `${NUMBER_FORMAT.format(value)} d`;
}

function formatPercent(value: number | null): string {
  if (value === null) return "—";
  return formatPercentFromRatio(value);
}

function formatMonth(month: string): string {
  if (month === "sem-data") return "Sem data";
  const [year, monthPart] = month.split("-");
  if (!year || !monthPart) return month;
  return `${monthPart}/${year}`;
}

/**
 * Rótulo honesto sobre a amostra. Uma média de permanência tirada de 2 saídas não é uma média
 * — e o §2 desta fase exige explicitamente ser honesto de que a métrica só fica confiável
 * depois de acumular histórico.
 */
/** "0 dia(s)" é literalmente verdade e mesmo assim não comunica nada. */
function describeHistoryWindow(days: number): string {
  if (days < 1) return "menos de um dia";
  const rounded = Math.round(days);
  return rounded === 1 ? "1 dia" : `${rounded} dias`;
}

function sampleLabel(stage: StageDurationDto): string {
  if (stage.sampleSize === 0) return "sem saídas medidas";
  return `n=${stage.sampleSize}`;
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc31 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function PipelinePage() {
  const navigate = useNavigate();
  const [pipelineFilter, setPipelineFilter] = useState("todos");
  const [dealTypeFilter, setDealTypeFilter] = useState("todos");

  const [aiRun, setAiRun] = useState<AiRunDto | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` para `useAsyncData` — `load` só era
   * chamada por este efeito (nenhum outro handler reaproveita/aguarda), caso puro de "buscar
   * quando os filtros mudam".
   */
  const pipelineQuery = useAsyncData<PipelineManagementDto>(async () => {
    try {
      return await getPipelineManagement({
        pipelineId: pipelineFilter === "todos" ? undefined : pipelineFilter,
        dealType: dealTypeFilter === "todos" ? undefined : dealTypeFilter,
      });
    } catch (err) {
      throw new Error(
        err instanceof ApiError ? err.message : "Não foi possível carregar o pipeline.",
        { cause: err },
      );
    }
  }, [pipelineFilter, dealTypeFilter]);
  const data = pipelineQuery.data;
  const loading = pipelineQuery.loading;
  const error = pipelineQuery.error?.message ?? null;

  /**
   * Execução real do agente Gestor Comercial sobre as tools novas desta fase
   * (`query_stage_bottlenecks`/`query_pipeline_forecast`/`query_pipeline_hygiene`). O polling
   * segue o mesmo padrão já usado nas telas de IA (doc 10 §3 Fase 10): dispara, acompanha
   * `getAiRun` até sair de `em_execucao`.
   */
  async function analyzeWithAi() {
    setAiLoading(true);
    setAiError(null);
    setAiRun(null);
    try {
      const { runId } = await runAgent("gestor-comercial", {});
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const run = await getAiRun(runId);
        if (run.status !== "em_execucao") {
          setAiRun(run);
          if (run.status === "falhou") {
            setAiError(run.errorMessage ?? "A execução da IA falhou.");
          }
          return;
        }
      }
      setAiError("A análise demorou mais que o esperado — consulte o histórico de execuções.");
    } catch (err) {
      setAiError(
        err instanceof ApiError ? err.message : "Não foi possível executar a análise de IA.",
      );
    } finally {
      setAiLoading(false);
    }
  }

  const stageColumns: ColumnDef<StageDurationDto>[] = useMemo(
    () => [
      { id: "etapa", header: "Etapa", accessorFn: (s) => s.stageName },
      {
        id: "abertas",
        header: "Abertas agora",
        accessorFn: (s) => s.currentCount,
        meta: { align: "right" },
      },
      {
        id: "valor",
        header: "Valor parado",
        accessorFn: (s) => s.currentValue,
        meta: { align: "right" },
        cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()),
      },
      {
        id: "permanencia",
        header: "Permanência média",
        accessorFn: (s) => s.avgDaysCompleted ?? -1,
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {formatDays(row.original.avgDaysCompleted)}{" "}
            <span className="text-[11px] text-text-muted">({sampleLabel(row.original)})</span>
          </span>
        ),
      },
      {
        id: "espera",
        header: "Espera das abertas",
        accessorFn: (s) => s.avgDaysCurrent ?? -1,
        meta: { align: "right" },
        cell: ({ row }) => formatDays(row.original.avgDaysCurrent),
      },
      {
        id: "conversao",
        header: "Conversão",
        accessorFn: (s) => s.conversionRate ?? -1,
        meta: { align: "right" },
        cell: ({ row }) => formatPercent(row.original.conversionRate),
      },
    ],
    [],
  );

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-3.5 px-6 py-8">
        <SkeletonStack widths={["70%", "45%", "85%", "60%", "80%"]} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-6 py-8">
        <EmptyState title="Erro ao carregar o pipeline" description={error} />
      </div>
    );
  }

  if (!data) return null;

  const { stageAnalytics } = data;
  const historyDays = stageAnalytics.historyDays;
  /**
   * O aviso de histórico curto não é decoração: com poucos dias de série, "permanência média"
   * mede quase só o tempo desde que a tabela começou a ser preenchida. Dizer isso na tela é o
   * que impede o gestor de tomar decisão de cobrança em cima de uma média que não existe.
   */
  const historyWarning =
    stageAnalytics.transitionsCount === 0
      ? "Ainda não há histórico de movimentação de etapa. Tempo médio, conversão e gargalo aparecem depois das primeiras movimentações."
      : historyDays !== null && historyDays < 30
        ? `O histórico de movimentação tem ${describeHistoryWindow(historyDays)} (${stageAnalytics.transitionsCount} transições). As médias abaixo são indicativas — só ficam confiáveis com algumas semanas acumuladas.`
        : null;

  const forecastChartData = data.forecastByMonth.map((bucket) => ({
    category: formatMonth(bucket.month),
    bruto: Math.round(bucket.value),
    ponderado: Math.round(bucket.weighted),
  }));

  const stageChartData = stageAnalytics.stages
    .filter((stage) => stage.stageType === "aberta")
    .map((stage) => ({
      category: stage.stageName,
      conversao: Math.round((stage.conversionRate ?? 0) * 100),
    }));

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-text">Pipeline</h1>
          <p className="mt-0.5 max-w-2xl font-sans text-[13px] text-text-soft">
            Visão gerencial: previsão, conversão entre etapas, gargalos e comparação. Para mover
            negócios, use{" "}
            <button
              type="button"
              className="font-medium text-accent underline underline-offset-2"
              onClick={() => void navigate({ to: "/app/opportunities" })}
            >
              Oportunidades
            </button>
            .
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[11px] font-medium text-text-muted">Pipeline</span>
            <Select
              value={pipelineFilter}
              onValueChange={setPipelineFilter}
              aria-label="Filtrar por pipeline"
              options={[
                { value: "todos", label: "Todos" },
                ...data.pipelines.map((pipeline) => ({
                  value: pipeline.id,
                  label: pipeline.name,
                })),
              ]}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[11px] font-medium text-text-muted">
              Tipo de negócio
            </span>
            <Select
              value={dealTypeFilter}
              onValueChange={setDealTypeFilter}
              aria-label="Filtrar por tipo de negócio"
              options={[
                { value: "todos", label: "Todos" },
                ...(Object.keys(DEAL_TYPE_LABEL) as DealType[]).map((key) => ({
                  value: key,
                  label: DEAL_TYPE_LABEL[key],
                })),
              ]}
            />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Negócios abertos" value={String(data.openCount)} />
        <StatTile label="Valor aberto" value={formatCurrencyBRL(data.openValue)} />
        <StatTile
          label="Previsão ponderada"
          value={formatCurrencyBRL(data.weightedForecastValue)}
        />
        <StatTile label="Sem probabilidade" value={String(data.opportunitiesWithoutProbability)} />
      </div>

      {data.truncated && data.truncationNote ? (
        <p className="rounded-ds border border-warning-border bg-warning-surface px-4 py-2.5 font-sans text-[12px] text-warning-text">
          {data.truncationNote}
        </p>
      ) : null}

      {data.opportunitiesWithoutProbability > 0 ? (
        <p className="rounded-ds border border-border bg-surface px-4 py-2.5 font-sans text-[12px] text-text-soft">
          {data.opportunitiesWithoutProbability} oportunidade(s) aberta(s) não têm probabilidade
          própria nem probabilidade sugerida na etapa — elas entram na previsão ponderada com peso
          zero, então o número acima é conservador.
        </p>
      ) : null}

      <section className="rounded-ds border border-border bg-surface px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Previsão de fechamento por mês
          </h2>
          <span className="font-sans text-[11px] text-text-muted">
            Bruto × ponderado pela probabilidade real
          </span>
        </div>
        {forecastChartData.length === 0 ? (
          <EmptyState
            title="Sem oportunidades abertas"
            description="Nenhum negócio aberto no filtro atual — não há previsão a projetar."
          />
        ) : (
          <BarChart
            data={forecastChartData}
            series={[
              { key: "bruto", label: "Valor bruto" },
              { key: "ponderado", label: "Ponderado" },
            ]}
            formatValue={(value) => formatCurrencyBRL(value)}
          />
        )}
      </section>

      <section className="rounded-ds border border-border bg-surface px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Etapas: tempo, espera e conversão
          </h2>
          {stageAnalytics.historySince ? (
            <span className="font-sans text-[11px] text-text-muted">
              Histórico desde{" "}
              {new Date(stageAnalytics.historySince).toLocaleDateString("pt-BR", {
                timeZone: "UTC",
              })}
            </span>
          ) : null}
        </div>

        {historyWarning ? (
          <p className="mb-3 rounded-ds border border-warning-border bg-warning-surface px-3 py-2 font-sans text-[12px] text-warning-text">
            {historyWarning}
          </p>
        ) : null}

        {stageAnalytics.bottleneck ? (
          <div className="mb-3 rounded-ds border border-border bg-mist px-3 py-2.5">
            <span className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Gargalo
            </span>
            <p className="mt-0.5 font-sans text-[13px] text-text">
              <strong className="font-semibold">{stageAnalytics.bottleneck.stageName}</strong> —{" "}
              {stageAnalytics.bottleneck.reason}
            </p>
          </div>
        ) : stageAnalytics.transitionsCount > 0 ? (
          <p className="mb-3 font-sans text-[12px] text-text-soft">
            Nenhuma etapa tem saídas medidas suficientes (mínimo de 3) para ser apontada como
            gargalo com honestidade.
          </p>
        ) : null}

        {stageAnalytics.stages.length === 0 ? (
          <EmptyState
            title="Sem histórico de etapas"
            description="As métricas por etapa aparecem depois das primeiras movimentações reais."
          />
        ) : (
          <div className="flex flex-col gap-4">
            <DataTable
              columns={stageColumns}
              data={stageAnalytics.stages}
              getRowId={(stage) => stage.stageId}
              caption="Etapas do pipeline: permanência, espera e conversão"
            />
            {stageChartData.length > 0 ? (
              // Altura menor que o padrão `aspect-[2/1]`: são poucas barras e um valor por
              // etapa — com a proporção padrão o gráfico ocupava mais tela que a tabela que ele
              // ilustra (achado da crítica visual).
              <BarChart
                data={stageChartData}
                series={[{ key: "conversao", label: "Conversão (%)" }]}
                formatValue={(value) => `${value}%`}
                className="aspect-auto h-56"
              />
            ) : null}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
        <section className="rounded-ds border border-border bg-surface px-4 py-4">
          <h2 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Comparação entre pipelines
          </h2>
          {data.pipelineComparison.length === 0 ? (
            <EmptyState
              title="Nenhum pipeline"
              description="Cadastre um pipeline na Administração."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {data.pipelineComparison.map((pipeline) => (
                <li
                  key={pipeline.pipelineId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-ds border border-border px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-sans text-[13px] font-medium text-text">
                        {pipeline.pipelineName}
                      </span>
                      {pipeline.dealType ? (
                        <Badge variant="inactive">
                          {DEAL_TYPE_LABEL[pipeline.dealType as DealType]}
                        </Badge>
                      ) : (
                        <Badge variant="warning">Sem tipo de negócio</Badge>
                      )}
                      {pipeline.isDefault ? <Badge variant="success">Padrão</Badge> : null}
                    </div>
                    <p className="mt-0.5 font-sans text-[11.5px] text-text-muted">
                      {pipeline.openCount} aberta(s) ·{" "}
                      {pipeline.winRate === null
                        ? "sem fechamentos"
                        : `${formatPercent(pipeline.winRate)} de vitória`}
                    </p>
                  </div>
                  <span className="font-sans text-[13px] font-semibold text-text">
                    {formatCurrencyBRL(pipeline.openValue)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-ds border border-border bg-surface px-4 py-4">
          <h2 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Comparação por vendedor
          </h2>
          {data.sellerComparison.length === 0 ? (
            <EmptyState
              title="Sem vendedores"
              description="Nenhuma oportunidade no filtro atual."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {data.sellerComparison.map((seller) => (
                <li
                  key={seller.sellerId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-ds border border-border px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="truncate font-sans text-[13px] font-medium text-text">
                      {seller.sellerName}
                    </span>
                    <p className="mt-0.5 font-sans text-[11.5px] text-text-muted">
                      {seller.openCount} aberta(s) · {seller.wonCount} ganha(s)
                      {seller.stalled > 0 ? ` · ${seller.stalled} parada(s)` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="font-sans text-[13px] font-semibold text-text">
                      {formatCurrencyBRL(seller.openValue)}
                    </div>
                    <div className="font-sans text-[11px] text-text-muted">
                      previsão {formatCurrencyBRL(seller.weighted)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-ds border border-border bg-surface px-4 py-4">
        <h2 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Negócios parados há 21 dias ou mais
        </h2>
        {data.stalledOpportunities.length === 0 ? (
          <EmptyState
            title="Nenhum negócio parado"
            description="Nenhuma oportunidade aberta está há 21 dias ou mais na mesma etapa."
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {data.stalledOpportunities.map((opportunity) => (
              <li
                key={opportunity.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-ds border border-border px-3 py-2"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    className="truncate text-left font-sans text-[13px] font-medium text-accent underline underline-offset-2"
                    onClick={() =>
                      void navigate({
                        to: "/app/opportunities/$opportunityId",
                        params: { opportunityId: opportunity.id },
                      })
                    }
                  >
                    {opportunity.name}
                  </button>
                  <p className="mt-0.5 font-sans text-[11.5px] text-text-muted">
                    {opportunity.companyName} · {opportunity.stageName} ·{" "}
                    {opportunity.ownerName ?? "sem responsável"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={badgeForDays(opportunity.daysInStage)}>
                    {opportunity.daysInStage} dias
                  </Badge>
                  <span className="font-sans text-[13px] font-semibold text-text">
                    {formatCurrencyBRL(opportunity.value)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-ds border border-border bg-surface px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Análise de IA do pipeline
            </h2>
            <p className="mt-0.5 font-sans text-[12px] text-text-soft">
              O agente Gestor Comercial lê os mesmos números desta tela (gargalo, previsão e higiene
              do funil) e comenta. Ele sugere; nada é executado sozinho.
            </p>
          </div>
          <Button onClick={() => void analyzeWithAi()} disabled={aiLoading}>
            {aiLoading ? "Analisando…" : "Analisar com IA"}
          </Button>
        </div>

        {/* Fase 2.5 (doc 18 §2.5 item 3): banner original usava classes Tailwind inexistentes
            (border-danger-border/bg-danger-surface/text-danger-text — nenhum token real do
            design system, nunca renderizavam borda/fundo/texto vermelho de verdade) — achado
            novo corrigido ao migrar para InlineError, que usa os tokens reais (border-danger/
            bg-danger-bg/text-danger). */}
        {aiError ? <InlineError message={aiError} variant="banner" /> : null}

        {aiRun && !aiError ? (
          <div className="flex flex-col gap-2">
            <p className="whitespace-pre-wrap font-sans text-[13px] text-text">
              {aiSummaryOf(aiRun)}
            </p>
            {aiRun.evidence ? (
              <p className="whitespace-pre-wrap font-sans text-[12px] text-text-soft">
                <span className="font-semibold">Evidência: </span>
                {aiRun.evidence}
              </p>
            ) : null}
            <p className="font-sans text-[11px] text-text-muted">
              Gerado por IA em{" "}
              {new Date(aiRun.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}{" "}
              — proveniência exigida pelo doc 14 §1.2. Confira os números na tela antes de agir.
            </p>
          </div>
        ) : null}

        {!aiRun && !aiError && !aiLoading ? (
          <p className="font-sans text-[12px] text-text-muted">
            Nenhuma análise nesta sessão. A execução consome orçamento de IA da organização.
          </p>
        ) : null}
      </section>
    </div>
  );
}

function badgeForDays(days: number | null): BadgeVariant {
  if (days === null) return "inactive";
  if (days >= 60) return "danger";
  if (days >= 30) return "warning";
  return "inactive";
}

/**
 * O `output` de uma execução é um jsonb livre por agente (`ai_runs.output`); o Gestor
 * Comercial escreve `summary`. Ler com fallback evita a tela quebrar se um agente futuro
 * gravar outro formato — e dizer "terminou sem resumo" é mais honesto que renderizar `{}`.
 */
function aiSummaryOf(run: AiRunDto): string {
  const output = run.output as { summary?: unknown } | null;
  if (output && typeof output.summary === "string" && output.summary.trim().length > 0) {
    return output.summary;
  }
  return "A execução terminou sem resumo.";
}
