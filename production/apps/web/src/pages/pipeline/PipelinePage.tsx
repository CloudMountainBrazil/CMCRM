import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { FunilPorEtapa } from "../../shared/FunilPorEtapa.js";
import { textoDaIA, textoDeFalha } from "../../shared/textoDaIA.js";
import { useContext as useCasca } from "react";
import { ShellDataContext } from "../../shell/ShellDataContext.js";
import { formatarTotaisPorMoeda } from "../../shared/currency.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useCapacidadeDaSessao, usePodeEscrever } from "../../shared/permissao.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  type BadgeVariant,
  BarChart,
  type BarChartSeries,
  BarChartLegend,
  Button,
  DataTable,
  EmptyState,
  KpiCard,
  KpiRow,
  PAGE_FRAME,
  SectionCard,
  Select,
  SkeletonStack,
} from "./ui.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import {
  getPipelineManagement,
  type PipelineManagementDto,
  type StageDurationDto,
} from "../../api/analytics.js";
import { ApiError } from "../../api/client.js";
import { deltaDeContagem, serieOuNada } from "../../api/trends.js";
import { getAiRun, runAgent, type AiRunDto } from "../../api/ai.js";
import { DEAL_TYPE_LABEL, type DealType } from "../../api/pipelines.js";
import { formatCurrencyBRL } from "../opportunities/format.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatCount, formatPercentFromRatio } from "../../shared/number.js";
import { formatEventDate } from "../../shared/datetime.js";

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

/** Mesma abreviacao de `formatCurrencyBRL`, so que com espaco nao separavel: o tick do eixo Y
 * quebrava em duas linhas ("R$" / "1,05M") quando o eixo fica estreito (achado do dono, 12/10). */
function formatCurrencyAxisLabel(value: number): string {
  return formatCurrencyBRL(value).replace(" ", "\u00A0");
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
function PipelinePageConteudo() {
  const navigate = useNavigate();
  const [pipelineFilter, setPipelineFilter] = useState("todos");
  const [dealTypeFilter, setDealTypeFilter] = useState("todos");

  // CRM-AUD2: "Analisar com IA" dispara um agente (`POST /ai/agents/.../run`, `business.write`).
  const podeEscrever = usePodeEscrever();
  const custoDaAnalise = useCustoDeIa(podeEscrever ? "agente:gestor-comercial" : null);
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
      throw new Error(mensagemDeCarregamento(err, "o pipeline"), { cause: err });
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
            setAiError(textoDeFalha(run.errorMessage, "A execução da IA falhou."));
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
            <span className="type-aux text-text-muted">({sampleLabel(row.original)})</span>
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

  usePageChrome({
    subtitle: (
      <span className="block max-w-2xl">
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
      </span>
    ),
    actions: data ? (
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 type-eyebrow">
          <span className="type-eyebrow text-text-muted">Pipeline</span>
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
        <label className="flex flex-col gap-1 type-eyebrow">
          <span className="type-eyebrow text-text-muted">Tipo de negócio</span>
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
    ) : undefined,
  });

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
        <SkeletonStack widths={["70%", "45%", "85%", "60%", "80%"]} />
      </div>
    );
  }

  if (error) {
    /*
     * Fase 8 do doc 19: o erro deixa de apagar a rota. A moldura continua — quem chegou aqui
     * continua sabendo onde está (o h1 da rota vive na Topbar) e consegue navegar para outro
     * lugar.
     */
    return (
      <div className={PAGE_FRAME}>
        <InlineError message={error} variant="banner" />
      </div>
    );
  }

  if (!data) return null;

  const { stageAnalytics } = data;
  const historyDays = stageAnalytics.historyDays;
  const staleLimite = stageAnalytics.staleStageDays;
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
  const forecastSeries: BarChartSeries[] = [
    { key: "bruto", label: "Valor bruto" },
    { key: "ponderado", label: "Ponderado" },
  ];

  const stageChartData = stageAnalytics.stages
    .filter((stage) => stage.stageType === "aberta")
    .map((stage) => ({
      category: stage.stageName,
      conversao: Math.round((stage.conversionRate ?? 0) * 100),
    }));

  /*
   * doc 21 Fase 3 — a espera das ABERTAS por etapa, ao lado da conversão.
   *
   * `avgDaysCurrent` (e não `avgDaysCompleted`): permanência é quanto tempo quem SAIU levou
   * para sair, e espera é há quanto tempo quem ainda está lá está parado. São grandezas
   * diferentes e é a segunda que o limite de negócio parado julga — o cabeçalho de
   * `stage-analytics.ts` é explícito sobre isso.
   *
   * Etapa sem nenhuma oportunidade aberta fica FORA em vez de entrar como zero: uma barra de
   * comprimento zero num gráfico de espera é lida como "aqui ninguém espera", quando o fato é
   * "aqui não há ninguém".
   */
  const stageWaitChartData = stageAnalytics.stages
    .filter((stage) => stage.stageType === "aberta")
    .filter((stage) => stage.currentCount > 0 && stage.avgDaysCurrent !== null)
    .map((stage) => ({
      category: stage.stageName,
      espera: Math.round((stage.avgDaysCurrent ?? 0) * 10) / 10,
    }));

  return (
    <div className={PAGE_FRAME}>
      {/*
        doc 19 Fase 6: a faixa era um grid de `StatTile` montado à mão, com a mesma anatomia
        que a Fase 0 declarou obrigatória mas sem passar por ela — inclusive o `String(n)` que
        os formatadores unificados (§5.0.5) existem para não deixar acontecer.

        doc 21 Fase 1: nesta faixa o que faltava era a BASE, não o absoluto — nenhum dos quatro
        é percentual. "Sem probabilidade: 34" não diz se são 34 de 40 negócios (a previsão é
        ficção) ou 34 de 900 (é ruído), e "Previsão ponderada: R$ 1,2 mi" não diz sobre quanto
        de pipeline aberto ela foi calculada. Os dois primeiros cartões SÃO essas bases, e por
        isso não recebem `scale`: ancorar um número no que já está ao lado dele é ruído.
      */}
      {/*
        doc 21 Fase 2 — a variação entra ao lado da `scale` que a Fase 1 deixou.

        "Sem probabilidade" é o indicador em que MENOR é melhor: cair significa menos negócios
        entrando na previsão com peso zero, e sai VERDE. A direção vem do servidor
        (`trends.*.trend`), nunca do sinal do número aqui — derivar a cor do sinal pintaria
        essa queda de vermelho, que é o defeito que o cabeçalho do `KpiCard` descreve.
      */}
      <KpiRow columns={4}>
        <KpiCard
          label="Negócios abertos"
          value={formatCount(data.openCount)}
          delta={deltaDeContagem(data.trends?.openCount)}
          sparklinePoints={serieOuNada(data.trends?.openCount.sparkline)}
        />
        <KpiCard
          label="Valor aberto"
          value={formatarTotaisPorMoeda(data.openValueByCurrency, data.openValue)}
          delta={deltaDeContagem(data.trends?.openValue)}
          sparklinePoints={serieOuNada(data.trends?.openValue.sparkline)}
        />
        <KpiCard
          label="Previsão ponderada"
          value={formatarTotaisPorMoeda(
            data.weightedForecastValueByCurrency,
            data.weightedForecastValue,
          )}
          scale={`de ${formatarTotaisPorMoeda(data.openValueByCurrency, data.openValue)} aberto`}
          delta={deltaDeContagem(data.trends?.weightedForecastValue)}
          sparklinePoints={serieOuNada(data.trends?.weightedForecastValue.sparkline)}
        />
        <KpiCard
          label="Sem probabilidade"
          value={formatCount(data.opportunitiesWithoutProbability)}
          scale={`de ${formatCount(data.openCount)} ${data.openCount === 1 ? "aberto" : "abertos"}`}
          caption="entram na previsão com peso zero"
          delta={deltaDeContagem(data.trends?.opportunitiesWithoutProbability)}
          sparklinePoints={serieOuNada(data.trends?.opportunitiesWithoutProbability.sparkline)}
        />
      </KpiRow>

      {/*
        Por que não há comparação, quando não há: filtro aplicado (a série diária é da
        organização inteira, sem recorte), perfil com recorte, ou histórico ainda enchendo.
      */}
      {data.trends?.note ? (
        <p className="font-sans type-aux text-text-muted">{data.trends.note}</p>
      ) : null}

      {data.truncated && data.truncationNote ? (
        <p className="rounded-lg border border-warning-border bg-warning-surface px-4 py-2.5 font-sans type-aux text-warning-text">
          {data.truncationNote}
        </p>
      ) : null}

      {data.opportunitiesWithoutProbability > 0 ? (
        <p className="rounded-lg border border-border bg-surface px-4 py-2.5 font-sans type-aux text-text-soft">
          {data.opportunitiesWithoutProbability} oportunidade(s) aberta(s) não têm probabilidade
          própria nem probabilidade sugerida na etapa — elas entram na previsão ponderada com peso
          zero, então o número acima é conservador.
        </p>
      ) : null}

      <SectionCard
        title="Previsão de fechamento por mês"
        actions={
          forecastChartData.length > 0 ? <BarChartLegend series={forecastSeries} /> : undefined
        }
      >
        {forecastChartData.length === 0 ? (
          <EmptyState
            title="Sem oportunidades abertas"
            description="Nenhum negócio aberto no filtro atual — não há previsão a projetar."
          />
        ) : (
          <BarChart
            data={forecastChartData}
            series={forecastSeries}
            formatValue={(value) => formatCurrencyAxisLabel(value)}
            legend={false}
          />
        )}
      </SectionCard>

      <SectionCard
        title="Etapas: tempo, espera e conversão"
        actions={
          stageAnalytics.historySince ? (
            <span className="font-sans type-aux text-text-muted">
              Histórico desde {formatEventDate(stageAnalytics.historySince)}
            </span>
          ) : null
        }
      >
        {historyWarning ? (
          <p className="mb-3 rounded-lg border border-warning-border bg-warning-surface px-3 py-2 font-sans type-aux text-warning-text">
            {historyWarning}
          </p>
        ) : null}

        {stageAnalytics.bottleneck ? (
          <div className="mb-3 rounded-lg border border-border bg-mist px-3 py-2.5">
            <span className="type-sub-title text-text-muted">Gargalo</span>
            <p className="mt-0.5 font-sans text-xs text-text">
              <strong className="font-semibold">{stageAnalytics.bottleneck.stageName}</strong> —{" "}
              {textoDaIA(stageAnalytics.bottleneck.reason)}
            </p>
          </div>
        ) : stageAnalytics.transitionsCount > 0 ? (
          <p className="mb-3 font-sans type-aux text-text-soft">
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
              <BarChart
                data={stageChartData}
                series={[{ key: "conversao", label: "Conversão (%)" }]}
                formatValue={(value) => `${value}%`}
              />
            ) : null}
            {stageWaitChartData.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <h3 className="type-card-title text-text">Espera das abertas por etapa</h3>
                {/*
                 * Deitado: o rótulo é o nome da etapa. Em pé, "Proposta enviada" sai na
                 * diagonal ou cortado, e o eixo passa a exigir esforço para ser lido.
                 *
                 * A cor aqui é ESTADO, não série — `corDaEspera` abaixo. A rotação categórica
                 * de `SERIES_COLOR_ORDER` faria uma etapa sair vermelha por acaso de índice e
                 * contradizer o selo de risco que aparece na mesma tela.
                 */}
                <BarChart
                  data={stageWaitChartData}
                  orientation="barras"
                  series={[{ key: "espera", label: "Espera (dias)" }]}
                  /* Espaco nao separavel entre numero e unidade: mesmo motivo de
                   * `formatCurrencyAxisLabel` — sem ele o rotulo quebra em duas linhas
                   * ("0" / "d") quando o eixo fica estreito (achado do dono, 12/10). */
                  formatValue={(value) => `${value}\u00A0d`}
                  colorOf={(datum) => corDaEspera(Number(datum.espera), staleLimite)}
                  threshold={{ value: staleLimite, label: `${staleLimite} dias` }}
                />
                <p className="font-sans type-aux text-text-muted">
                  Média de dias que as oportunidades abertas estão paradas em cada etapa. Acima de{" "}
                  {staleLimite} dias a etapa é marcada como parada — o mesmo limite que alimenta a
                  lista de negócios parados abaixo.
                </p>
              </div>
            ) : null}
          </div>
        )}
      </SectionCard>

      {data.funnel && data.funnel.length > 0 ? (
        <SectionCard title="Funil por etapa">
          <p className="mb-2 font-sans type-aux text-text-muted">
            Negócios abertos do funil {data.funnelPipelineName}.
          </p>
          <FunilPorEtapa
            stages={data.funnel}
            filtro={{
              situacao: "aberta",
              ...(dealTypeFilter === "todos" ? {} : { tipo: dealTypeFilter }),
            }}
            onAbrir={(parametros) =>
              void navigate({ to: "/app/opportunities", search: parametros })
            }
          />
        </SectionCard>
      ) : null}

      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
        <SectionCard title="Comparação entre pipelines">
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
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-sans text-xs font-medium text-text">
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
                    <p className="mt-0.5 font-sans type-aux text-text-muted">
                      {pipeline.openCount} aberta(s) ·{" "}
                      {pipeline.winRate === null
                        ? "sem fechamentos"
                        : `${formatPercent(pipeline.winRate)} de vitória`}
                    </p>
                  </div>
                  <span className="font-sans text-xs font-semibold text-text">
                    {formatarTotaisPorMoeda(pipeline.openValueByCurrency, pipeline.openValue)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title="Comparação por vendedor">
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
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="truncate font-sans text-xs font-medium text-text">
                      {seller.sellerName}
                    </span>
                    <p className="mt-0.5 font-sans type-aux text-text-muted">
                      {seller.openCount} aberta(s) · {seller.wonCount} ganha(s)
                      {seller.stalled > 0 ? ` · ${seller.stalled} parada(s)` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="font-sans text-xs font-semibold text-text">
                      {formatarTotaisPorMoeda(seller.openValueByCurrency, seller.openValue)}
                    </div>
                    <div className="font-sans type-aux text-text-muted">
                      previsão {formatCurrencyBRL(seller.weighted)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      <SectionCard title="Negócios parados há 21 dias ou mais">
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
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    className="truncate text-left font-sans text-xs font-medium text-accent underline underline-offset-2"
                    onClick={() =>
                      void navigate({
                        to: "/app/opportunities/$opportunityId",
                        params: { opportunityId: opportunity.id },
                      })
                    }
                  >
                    {opportunity.name}
                  </button>
                  <p className="mt-0.5 font-sans type-aux text-text-muted">
                    {opportunity.companyName} · {opportunity.stageName} ·{" "}
                    {opportunity.ownerName ?? "sem responsável"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={badgeForDays(opportunity.daysInStage)}>
                    {opportunity.daysInStage} dias
                  </Badge>
                  <span className="font-sans text-xs font-semibold text-text">
                    {formatCurrencyBRL(opportunity.value, opportunity.currency)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Análise de IA do pipeline"
        description="O agente Gestor Comercial lê os mesmos números desta tela (gargalo, previsão e higiene do funil) e comenta. Ele sugere; nada é executado sozinho."
        actions={
          podeEscrever ? (
            <Button
              onClick={() => void analyzeWithAi()}
              disabled={aiLoading || custoDaAnalise.bloqueado}
            >
              {aiLoading ? "Analisando…" : "Analisar com IA"}
            </Button>
          ) : undefined
        }
      >
        {podeEscrever ? <AvisoDeCustoDeIa custo={custoDaAnalise} /> : null}
        {/* Fase 2.5 (doc 18 §2.5 item 3): banner original usava classes Tailwind inexistentes
            (border-danger-border/bg-danger-surface/text-danger-text — nenhum token real do
            design system, nunca renderizavam borda/fundo/texto vermelho de verdade) — achado
            novo corrigido ao migrar para InlineError, que usa os tokens reais (border-danger/
            bg-danger-bg/text-danger). */}
        {aiError ? <InlineError message={aiError} variant="banner" /> : null}

        {aiRun && !aiError ? (
          <div className="flex flex-col gap-2">
            <p className="whitespace-pre-wrap font-sans text-xs text-text">{aiSummaryOf(aiRun)}</p>
            {aiRun.evidence ? (
              <p className="whitespace-pre-wrap font-sans type-aux text-text-soft">
                <span className="font-semibold">Evidência: </span>
                {textoDaIA(aiRun.evidence)}
              </p>
            ) : null}
            <p className="font-sans type-aux text-text-muted">
              Gerado por IA em{" "}
              {new Date(aiRun.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}{" "}
              — confira os números na tela antes de agir.
            </p>
          </div>
        ) : null}

        {!aiRun && !aiError && !aiLoading ? (
          <p className="font-sans type-aux text-text-muted">
            Nenhuma análise nesta sessão. A execução consome orçamento de IA da organização.
          </p>
        ) : null}
      </SectionCard>
    </div>
  );
}

/**
 * Cor da barra de espera — doc 21 Fase 3.
 *
 * Dois estados e não uma rampa: a pergunta que a barra responde é binária ("esta etapa passou
 * do limite?"), e o comprimento da barra já conta a magnitude. `--danger` é exatamente o
 * vermelho do `Badge` de risco, para a mesma tela não usar duas linguagens de cor para dizer a
 * mesma coisa.
 */
function corDaEspera(dias: number, limite: number): string {
  return dias >= limite ? "var(--danger)" : "var(--accent)";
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
    return textoDaIA(output.summary);
  }
  return "A execução terminou sem resumo.";
}

/**
 * CRM-AUD2: todo `GET /analytics/*` desta tela exige `reports.view`. Sem a capacidade a tela diz
 * isso em vez de pedir e levar 403; enquanto a sessão não chegou, não decide.
 */
export function PipelinePage() {
  const casca = useCasca(ShellDataContext);
  const podeVerRelatorios = useCapacidadeDaSessao("reports.view");
  // Sem a permissão resolvida a tela espera; se a sessão FALHOU, ela diz (antes ficava em branco).
  if (podeVerRelatorios === null) {
    if (!casca?.indisponivel) return null;
    return (
      <div className="px-4 py-6 lg:px-6 lg:py-8">
        <InlineError
          variant="banner"
          message={casca.motivoDaIndisponibilidade ?? "Não foi possível carregar a tela."}
          onRetry={recarregar}
        />
      </div>
    );
  }
  if (!podeVerRelatorios) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <EmptyState
          title="Seu perfil de acesso não inclui o Pipeline"
          description="Esta visão usa os relatórios da organização. Peça ao administrador a permissão de relatórios."
        />
      </div>
    );
  }
  return <PipelinePageConteudo />;
}
