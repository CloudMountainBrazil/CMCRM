import { FunilPorEtapa } from "../../shared/FunilPorEtapa.js";
import { semDataIso } from "../../shared/datetime.js";
import { useContext as useCasca } from "react";
import { ShellDataContext } from "../../shell/ShellDataContext.js";
import { textoDaIA } from "../../shared/textoDaIA.js";
import { EditarMetaDialog } from "./EditarMetaDialog.js";
import { formatarTotaisPorMoeda } from "../../shared/currency.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useCapacidadeDaSessao } from "../../shared/permissao.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  AlertTriangle,
  BarChart3,
  Compass,
  FileEdit,
  LayoutDashboard,
  Scale,
  ShieldCheck,
  Target,
  UserCheck,
} from "lucide-react";
import {
  Badge,
  type BadgeVariant,
  Button,
  DataTable,
  DistributionPieChart,
  EmptyState,
  Field,
  Input,
  LineChart,
  PAGE_FRAME,
  SectionCard,
  Select,
  SkeletonStack,
  StatTile,
  Tabs,
} from "./ui.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import {
  getClosingMetrics,
  getDataQuality,
  getForecast,
  getHealthTrend,
  runBulkAction,
  getLeadOriginPerformance,
  getPipelineOverview,
  getPipelineRisk,
  getSellerActivity,
  type ClosingMetricsDto,
  type DataQualityDto,
  type ForecastDto,
  type LeadOriginPerformanceDto,
  type HealthTrendDto,
  type PipelineOverviewDto,
  type PipelineRiskDto,
  type PipelineRiskItemDto,
  type QualityIssueGroupDto,
  type RiskSeverity,
  type SellerActivityDto,
  type WinRateBucketDto,
} from "../../api/analytics.js";
import { ApiError } from "../../api/client.js";
import { getMyOrganization } from "../../api/organizations.js";
import { ManualReportsPanel } from "./ManualReportsPanel.js";
import { ValueAccuracyTab } from "./ValueAccuracyTab.js";
import {
  CreateSalesTargetDialog,
  formatMetricValue,
} from "../../shared/CreateSalesTargetDialog.js";
import { opportunityOriginLabel } from "../../api/opportunities.js";
import { comRotuloDeOrigem } from "./origem.js";
import { deleteSalesTarget } from "../../api/sales-targets.js";
import { formatCloseDate, formatCurrencyBRL } from "../opportunities/format.js";
import { PipelinePorVertical } from "./PipelinePorVertical.js";
import { AcaoAoVendedorDialog } from "./AcaoAoVendedorDialog.js";
import { listTeams, listUsers, type TeamDto, type UserDto } from "../../api/users-teams.js";
import { formatPercentFromRatio } from "../../shared/number.js";
import {
  podeAtribuirSemDono,
  temCapacidade,
  useUsuarioDaSessao,
  veTodasAsMetas,
} from "../../shell/useSession.js";

const ALL_TEAMS_FILTER = "todas";

/** Valores aceitos em `?tab=` — mantenha em sincronia com os `items` do `<Tabs>` no fim do arquivo. */
const TAB_VALUES = [
  "visao-geral",
  "pipeline-risco",
  "qualidade-dados",
  "metricas-fechamento",
  "metas-forecast",
  "atividade-vendedor",
  "origem-lead",
  "estimativa-realidade",
  "relatorio-manual",
];

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return formatPercentFromRatio(value);
}

function formatDays(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} dias`;
}

function currentMonthRange(timeZone: string): { start: string; end: string } {
  const [year, month] = new Date().toLocaleDateString("en-CA", { timeZone }).split("-").map(Number);
  const day = (m: number, d: number) => new Date(Date.UTC(year!, m, d)).toISOString().slice(0, 10);
  return { start: day(month! - 1, 1), end: day(month!, 0) };
}

/**
 * doc 14 Fase 5 escopo 5: a severidade passou de 2 níveis derivados de 2 sinais para 4 níveis
 * com fatores explicados. `BadgeVariant` do design system tem 4 valores e nenhum deles é
 * "crítico" — crítico e alto compartilham `danger`, e o texto do badge é o que os distingue.
 */
const SEVERITY_VARIANT: Record<RiskSeverity, BadgeVariant> = {
  critico: "danger",
  alto: "danger",
  medio: "warning",
  baixo: "inactive",
};

const SEVERITY_LABEL: Record<RiskSeverity, string> = {
  critico: "Crítico",
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};

/**
 * Fase 10 (doc 12 §3) — decisão do proprietário do produto ("todos", ao ser apresentadas as
 * 4 telas candidatas): as 4 dimensões viram um seletor sobre UM `DistributionPieChart`
 * reaproveitável, não 4 gráficos fixos lado a lado — evita repetir quase o mesmo card 4x e
 * usa o componente exatamente como pensado ("pode ser usado em vários relatórios").
 */
const DISTRIBUTION_DIMENSIONS = [
  { value: "estagio", label: "Por etapa" },
  { value: "origem", label: "Por origem do lead" },
  { value: "equipe", label: "Por equipe" },
  { value: "vendedor", label: "Por vendedor" },
  { value: "vertical", label: "Por vertical" },
  { value: "subvertical", label: "Por subvertical" },
] as const;
type DistributionDimension = (typeof DISTRIBUTION_DIMENSIONS)[number]["value"];

const TARGET_TYPE_LABEL: Record<ForecastDto["targetType"], string> = {
  organizacao: "organização",
  equipe: "equipe",
  vendedor: "vendedor",
};

const TARGET_STATUS_LABEL: Record<ForecastDto["status"], string> = {
  atingida: "Atingida",
  no_caminho: "No caminho",
  nao_iniciada: "Não iniciada",
  em_risco: "Em risco",
  sem_dado: "Sem dado",
};

const TARGET_STATUS_VARIANT: Record<ForecastDto["status"], BadgeVariant> = {
  atingida: "success",
  no_caminho: "success",
  nao_iniciada: "inactive",
  em_risco: "danger",
  sem_dado: "inactive",
};

/**
 * `/app/reports` (doc 10 §3 Fase 11) — porta a estrutura de 3 abas de
 * `a tela navegável de validação do Gate E/src/pages/reports/ReportsPage.tsx`, agora consumindo os 3 endpoints
 * reais de `analytics` (`api/analytics.ts`), sem nenhum KPI hardcoded. "Criar ação ao
 * vendedor" cria uma tarefa real (`api/tasks.ts`, mesma função da Fase 4), não mais um objeto
 * `Task` fictício em `useState` como no protótipo.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc40 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
function ReportsPageConteudo() {
  const navigate = useNavigate();
  /*
   * CRM-AUD: cada ação de escrita desta tela segue a permissão que o servidor exige para ela —
   * `business.write` (tarefa, ação em lote, meta pessoal) e `sales_targets.write` (meta de
   * liderança). O Visualizador só lê; o Gestor não gerencia a meta da organização.
   */
  const { user: usuarioDaSessao } = useUsuarioDaSessao();
  const podeEscrever = temCapacidade(usuarioDaSessao, "business.write");
  const podeGerirMetas = temCapacidade(usuarioDaSessao, "sales_targets.write");
  /**
   * CRM-L3 (item 2, dono): "Atribuir responsável" em lote aparece SÓ para perfil comercial — o mesmo
   * critério do servidor (`assertViewerPodeAtribuir`, 403 para os demais): Administrador, Executivo e
   * Gestor. Criar tarefa em lote segue `business.write`. Antes os dois usavam só `business.write`, e
   * Diretor e Pré-vendas viam um botão que o servidor recusava.
   */
  const podeAtribuir = podeAtribuirSemDono(usuarioDaSessao);
  /** CRM-L3b: só Administrador, Gestor e Diretor leem a organização; os demais, a própria meta. */
  const verTodas = veTodasAsMetas(usuarioDaSessao);
  const podeAgirEmLote = (acao: "criar_tarefa" | "atribuir_responsavel") =>
    podeEscrever && (acao !== "atribuir_responsavel" || podeAtribuir);
  /** CRM-AUD2: meta pessoal só o dono remove (servidor: 403/404 para os demais, Gestor e Diretor inclusive). */
  const podeRemoverMeta = (meta: ForecastDto) =>
    meta.source === "lider"
      ? podeGerirMetas
      : podeEscrever && !!usuarioDaSessao && meta.ownerUserId === usuarioDaSessao.id;
  /**
   * Doc 14 Fase 5 escopo 5 (D23) — **a correção do "não tem nada"**.
   *
   * "Pipeline em risco" e "Qualidade dos dados" sempre apontaram para `/app/reports`, e esta
   * página abria a primeira aba (Visão geral) em qualquer caso: o conteúdo existia nas abas
   * `pipeline-risco`/`qualidade-dados` e nenhum dos dois itens de menu chegava até ele. Agora a
   * aba vem da URL, o que também torna cada aba um endereço compartilhável.
   *
   * Uma aba desconhecida na query cai na Visão geral em vez de renderizar vazio.
   */
  const searchTab = useSearch({ from: "/app/reports", select: (search) => search.tab });
  const activeTab = TAB_VALUES.includes(searchTab ?? "") ? searchTab! : "visao-geral";

  function handleTabChange(next: string) {
    void navigate({
      to: "/app/reports",
      search: next === "visao-geral" ? {} : { tab: next },
      replace: true,
    });
  }

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Fase 8 do doc 19: blocos que não vieram, por nome — a tela mostra os que vieram. */
  const [blocosIndisponiveis, setBlocosIndisponiveis] = useState<string[]>([]);
  const [overview, setOverview] = useState<PipelineOverviewDto | null>(null);
  const [risky, setRisky] = useState<PipelineRiskDto | null>(null);
  const [severityFilter, setSeverityFilter] = useState("todas");
  const [selectedIssueIds, setSelectedIssueIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkAssignee, setBulkAssignee] = useState("");
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  const [trend, setTrend] = useState<HealthTrendDto | null>(null);
  const [riskyLoading, setRiskyLoading] = useState(false);
  const [quality, setQuality] = useState<DataQualityDto | null>(null);
  const [teams, setTeams] = useState<TeamDto[]>([]);
  const [teamFilter, setTeamFilter] = useState(ALL_TEAMS_FILTER);
  const [createdTaskFor, setCreatedTaskFor] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [distributionDimension, setDistributionDimension] =
    useState<DistributionDimension>("estagio");

  // Fase 18 (doc 12 §3) — Grupo 1 "Métricas de fechamento".
  const [closing, setClosing] = useState<ClosingMetricsDto | null>(null);
  const [closingPeriodStart, setClosingPeriodStart] = useState("");
  const [closingPeriodEnd, setClosingPeriodEnd] = useState("");
  const [closingLoading, setClosingLoading] = useState(false);

  // Grupo 2 "Metas e forecast".
  const [forecast, setForecast] = useState<ForecastDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [targetActionError, setTargetActionError] = useState<string | null>(null);
  const [metaEmEdicao, setMetaEmEdicao] = useState<ForecastDto | null>(null);

  // Grupo 3 "Atividade por vendedor".
  const [sellerActivity, setSellerActivity] = useState<SellerActivityDto[]>([]);
  const [sellerPeriodStart, setSellerPeriodStart] = useState("");
  const [sellerPeriodEnd, setSellerPeriodEnd] = useState("");
  const [sellerActivityLoading, setSellerActivityLoading] = useState(false);

  // Grupo 4 "Origem de lead → performance".
  const [leadOrigin, setLeadOrigin] = useState<LeadOriginPerformanceDto[]>([]);

  function reloadForecast() {
    return getForecast()
      .then(setForecast)
      .catch((err) => setTargetActionError(mensagemDeCarregamento(err, "metas de vendas")));
  }

  useEffect(() => {
    /*
     * **Fase 8 do doc 19 — resiliência por bloco, do lado do cliente.**
     *
     * Isto era um `Promise.all` de dez chamadas: UMA falhar rejeitava o conjunto, o `.catch`
     * setava `error`, e o gate de render lá embaixo devolvia só a mensagem — apagando os dez
     * blocos da tela por causa de um. É o mesmo defeito que o achado A06 descreveu para o Meu
     * Dia, e a Fase 1 resolveu no servidor com `guard()`: aqui a fonte são dez endpoints
     * independentes, então o `guard` é o `allSettled`.
     *
     * Dois dos dez são estruturais — `overview` e `quality` alimentam o cabeçalho e as abas, e
     * sem eles não há tela. Esses continuam podendo derrubar o render. Os outros oito degradam
     * sozinhos: o bloco que falhou some, os demais aparecem, e o topo diz o que faltou.
     */
    // Mês corrente no fuso da organização; sem ela, o servidor escolhe.
    const atividadeDoMes = () =>
      getMyOrganization()
        .then((organizacao) => currentMonthRange(organizacao.timezone))
        .catch(() => null)
        .then((mes) => {
          if (mes) {
            setSellerPeriodStart(mes.start);
            setSellerPeriodEnd(mes.end);
          }
          return getSellerActivity(mes?.start, mes?.end);
        });

    void (async () => {
      const [
        overviewR,
        riskyR,
        qualityR,
        teamsR,
        usersR,
        closingR,
        forecastR,
        sellerActivityR,
        leadOriginR,
        trendR,
      ] = await Promise.allSettled([
        getPipelineOverview(),
        getPipelineRisk(),
        getDataQuality(),
        listTeams(),
        listUsers(),
        getClosingMetrics(),
        getForecast(),
        atividadeDoMes(),
        getLeadOriginPerformance(),
        getHealthTrend(30),
      ]);

      const faltando: string[] = [];
      const aplicar = <T,>(
        resultado: PromiseSettledResult<T>,
        nomeDoBloco: string,
        guardar: (valor: T) => void,
      ) => {
        if (resultado.status === "fulfilled") guardar(resultado.value);
        else faltando.push(nomeDoBloco);
      };

      aplicar(overviewR, "a visão geral", setOverview);
      aplicar(riskyR, "os negócios em risco", setRisky);
      aplicar(qualityR, "a qualidade dos dados", setQuality);
      aplicar(teamsR, "as equipes", setTeams);
      aplicar(usersR, "os vendedores", setUsers);
      aplicar(closingR, "as métricas de fechamento", setClosing);
      aplicar(forecastR, "o forecast", setForecast);
      aplicar(sellerActivityR, "a atividade por vendedor", setSellerActivity);
      aplicar(leadOriginR, "a performance por origem", setLeadOrigin);
      aplicar(trendR, "a tendência de saúde", setTrend);

      if (overviewR.status === "rejected") {
        setError(mensagemDeCarregamento(overviewR.reason, "os relatórios"));
      } else if (qualityR.status === "rejected") {
        setError(mensagemDeCarregamento(qualityR.reason, "os relatórios"));
      } else if (faltando.length > 0) {
        /*
         * Aviso, não erro de tela: o resto do relatório está aí e é legítimo. O que a frase
         * precisa dizer é QUAL parte não veio, para ninguém ler um gráfico incompleto achando
         * que ele está completo.
         */
        setBlocosIndisponiveis(faltando);
      }
      setLoading(false);
    })();
  }, []);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): este e os 2 efeitos seguintes (`sellerActivity`/`risky`)
   * são justificados como exceção ao `useAsyncData` — cada um reage a um filtro PRÓPRIO, mas
   * só depois que a carga inicial (efeito acima) já preencheu o mesmo dado com os filtros
   * padrão; migrar dispararia um fetch duplicado no mount (o hook sempre roda ao montar,
   * não tem como herdar o "pulei porque a carga inicial já cobriu isso" do `if (loading)
   * return`).
   */
  useEffect(() => {
    if (loading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: reage a filtro próprio depois da carga inicial já ter preenchido o mesmo dado, migrar duplicaria o fetch no mount.
    setClosingLoading(true);
    getClosingMetrics(closingPeriodStart || undefined, closingPeriodEnd || undefined)
      .then(setClosing)
      .catch((err) =>
        setActionError(
          err instanceof ApiError
            ? err.message
            : "Não foi possível filtrar métricas de fechamento.",
        ),
      )
      .finally(() => setClosingLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só reage à troca de período, não ao carregamento inicial.
  }, [closingPeriodStart, closingPeriodEnd]);

  useEffect(() => {
    if (loading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado no efeito de `closing` acima: mesma classe de exceção.
    setSellerActivityLoading(true);
    getSellerActivity(sellerPeriodStart, sellerPeriodEnd)
      .then(setSellerActivity)
      .catch((err) =>
        setActionError(
          err instanceof ApiError
            ? err.message
            : "Não foi possível filtrar atividade por vendedor.",
        ),
      )
      .finally(() => setSellerActivityLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só reage à troca de período, não ao carregamento inicial.
  }, [sellerPeriodStart, sellerPeriodEnd]);

  // Refiltra no backend (`teamId` real, resolvido via `owner_user_id -> users.team_id` em
  // `AnalyticsService`) sempre que o filtro de equipe muda — nunca um filtro em memória sem
  // o dado de equipe do dono (o DTO de risco não carrega `teamId`, só `ownerUserId`/`ownerName`).
  useEffect(() => {
    if (loading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado no efeito de `closing` acima: mesma classe de exceção.
    setRiskyLoading(true);
    getPipelineRisk(
      teamFilter === ALL_TEAMS_FILTER ? undefined : teamFilter,
      severityFilter === "todas" ? undefined : severityFilter,
    )
      .then(setRisky)
      .catch((err) =>
        setActionError(
          err instanceof ApiError ? err.message : "Não foi possível filtrar por equipe.",
        ),
      )
      .finally(() => setRiskyLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só reage à troca de equipe, não ao carregamento inicial (já feito acima)
  }, [teamFilter, severityFilter]);

  usePageChrome({
    subtitle:
      "Visão consolidada de pipeline e qualidade de dados, calculada a partir dos registros atuais.",
  });

  if (loading) {
    return (
      <div
        className="flex flex-col gap-3 px-4 py-6 lg:px-6 lg:py-8"
        aria-live="polite"
        aria-busy="true"
      >
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (error || !overview || !quality) {
    return (
      <div className="px-4 py-6 lg:px-6 lg:py-8">
        <InlineError
          message={error ?? "Não foi possível carregar os relatórios."}
          className="type-aux"
          onRetry={recarregar}
        />
      </div>
    );
  }

  const avisoDeBlocosIndisponiveis =
    blocosIndisponiveis.length > 0
      ? `Esta tela está incompleta: não foi possível carregar ${blocosIndisponiveis.join(", ")}. O resto do relatório está correto.`
      : null;

  const riskyFiltered = risky?.items ?? [];

  const distributionSlicesByDimension: Record<
    DistributionDimension,
    PipelineOverviewDto["distributionByStage"]
  > = {
    estagio: overview.distributionByStage,
    origem: overview.distributionByOrigin,
    equipe: overview.distributionByTeam,
    vertical: overview.distributionByVertical ?? [],
    subvertical: overview.distributionBySubvertical ?? [],
    vendedor: overview.distributionBySeller,
  };
  const hasAnyDistribution = DISTRIBUTION_DIMENSIONS.some(
    (d) => distributionSlicesByDimension[d.value].length > 0,
  );

  const overviewTab = (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={
            overview.funnelPipelineName ? "Pipeline aberto (todos os funis)" : "Pipeline aberto"
          }
          value={formatarTotaisPorMoeda(
            overview.openPipelineValueByCurrency,
            overview.openPipelineValue,
          )}
        />
        <StatTile
          label={overview.funnelPipelineName ? "Ganho (todos os funis)" : "Ganho (etapa Ganha)"}
          value={formatarTotaisPorMoeda(overview.wonValueByCurrency, overview.wonValue)}
        />
        <StatTile
          label="Oportunidades em risco (com algum alerta)"
          value={String(overview.riskyOpportunitiesCount)}
        />
        <StatTile label="Tarefas atrasadas" value={String(overview.overdueTasksCount)} />
      </div>
      <p className="font-sans type-aux text-text-muted">
        {overview.openOpportunitiesCount} oportunidades abertas em {overview.companiesCount}{" "}
        empresas cadastradas.
      </p>
      {overview.funnel.length > 0 ? (
        <SectionCard title="Funil por etapa">
          {overview.funnelPipelineName ? (
            <p className="font-sans type-aux text-text-muted">
              Só o funil {overview.funnelPipelineName}. Os totais acima somam todos os funis.
            </p>
          ) : null}
          <FunilPorEtapa
            stages={overview.funnel}
            onAbrir={(parametros) =>
              void navigate({ to: "/app/opportunities", search: parametros })
            }
          />
        </SectionCard>
      ) : null}
      {overview.distributionByVertical ? (
        <PipelinePorVertical slices={overview.distributionByVertical} />
      ) : null}
      {hasAnyDistribution ? (
        <SectionCard
          title="Distribuição do pipeline aberto"
          actions={
            <Select
              aria-label="Dimensão da distribuição"
              value={distributionDimension}
              onValueChange={(v) => setDistributionDimension(v as DistributionDimension)}
              options={DISTRIBUTION_DIMENSIONS.map((d) => ({ value: d.value, label: d.label }))}
              className="w-48"
            />
          }
        >
          {distributionSlicesByDimension[distributionDimension].length > 0 ? (
            <DistributionPieChart slices={distributionSlicesByDimension[distributionDimension]} />
          ) : (
            <p className="font-sans type-aux text-text-muted">
              Sem oportunidades abertas com dado suficiente nesta dimensão.
            </p>
          )}
        </SectionCard>
      ) : null}
    </div>
  );

  const riskColumns: ColumnDef<PipelineRiskItemDto>[] = [
    {
      id: "nome",
      header: "Oportunidade",
      accessorFn: (o) => o.name,
      cell: ({ row }) => (
        <button
          type="button"
          className="text-left font-semibold text-text hover:text-accent"
          onClick={() =>
            void navigate({
              to: "/app/opportunities/$opportunityId",
              params: { opportunityId: row.original.id },
            })
          }
        >
          {row.original.name}
        </button>
      ),
    },
    { id: "empresa", header: "Empresa", accessorFn: (o) => o.companyName },
    {
      id: "valor",
      header: "Valor",
      accessorFn: (o) => Number(o.value),
      meta: { align: "right" },
      cell: ({ row }) => formatCurrencyBRL(Number(row.original.value), row.original.currency),
    },
    { id: "vendedor", header: "Vendedor", accessorFn: (o) => o.ownerName ?? "—" },
    {
      id: "severidade",
      header: "Severidade",
      accessorFn: (o) => o.severity,
      cell: ({ row }) => (
        <Badge variant={SEVERITY_VARIANT[row.original.severity]}>
          {SEVERITY_LABEL[row.original.severity]}
        </Badge>
      ),
    },
    {
      id: "parada",
      header: "Parada há",
      accessorFn: (o) => o.daysInStage ?? -1,
      meta: { align: "right" },
      cell: ({ row }) =>
        row.original.daysInStage === null ? (
          <span className="text-text-muted">sem histórico</span>
        ) : (
          `${row.original.daysInStage} d`
        ),
    },
    {
      id: "motivos",
      header: "Fatores",
      accessorFn: (o) => textoDaIA(o.factors.map((f) => f.label).join(", ")),
      cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
    },
    {
      id: "acoes",
      header: "",
      accessorFn: () => "",
      cell: ({ row }) =>
        createdTaskFor.has(row.original.id) ? (
          <span className="font-sans type-aux text-success">Tarefa criada</span>
        ) : podeEscrever ? (
          <AcaoAoVendedorDialog
            oportunidade={row.original}
            onCriada={(id) => setCreatedTaskFor((current) => new Set(current).add(id))}
          />
        ) : null,
    },
  ];

  let riskyFilteredBody: ReactNode;
  if (riskyLoading) {
    riskyFilteredBody = <SkeletonStack widths={["60%", "40%"]} />;
  } else if (riskyFiltered.length === 0) {
    riskyFilteredBody = (
      <EmptyState
        title="Nenhuma oportunidade em risco nesta equipe"
        description="Ajuste o filtro de equipe para ver outras oportunidades."
      />
    );
  } else {
    riskyFilteredBody = (
      <DataTable
        columns={riskColumns}
        data={riskyFiltered}
        getRowId={(o) => o.id}
        caption="Pipeline em risco"
      />
    );
  }

  /**
   * "Pipeline em risco" (doc 14 Fase 5 escopo 5). O conteúdo já existia; o que faltava era o
   * item de menu selecionar esta aba — e severidade/impacto/responsável/ação em lote, que é o
   * que transforma uma lista em algo acionável.
   */
  const riskTab = (
    <div className="flex flex-col gap-3">
      {actionError ? <InlineError message={actionError} /> : null}

      {risky ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Negócios em risco" value={String(risky.items.length)} />
          <StatTile
            label="Valor em risco"
            value={formatarTotaisPorMoeda(risky.totalValueAtRiskByCurrency, risky.totalValueAtRisk)}
          />
          <StatTile
            label="Crítico + alto"
            value={String(
              (risky.countsBySeverity.critico ?? 0) + (risky.countsBySeverity.alto ?? 0),
            )}
          />
          <StatTile
            label="Valor crítico"
            value={formatCurrencyBRL(risky.valueAtRiskBySeverity.critico ?? 0)}
          />
        </div>
      ) : null}

      {risky && !risky.historyAvailable ? (
        <p className="rounded-lg border border-border bg-surface px-4 py-2.5 font-sans type-aux text-text-soft">
          Ainda não há histórico de movimentação de etapa nesta organização: o fator "parada na
          mesma etapa" não entra no cálculo até as primeiras movimentações acontecerem.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Select
          aria-label="Filtrar por equipe"
          value={teamFilter}
          onValueChange={setTeamFilter}
          options={[
            { value: ALL_TEAMS_FILTER, label: "Equipe: todas" },
            ...teams.map((team) => ({ value: team.id, label: team.name })),
          ]}
          className="w-48"
        />
        <Select
          aria-label="Filtrar por severidade"
          value={severityFilter}
          onValueChange={setSeverityFilter}
          options={[
            { value: "todas", label: "Severidade: todas" },
            { value: "critico", label: "Crítico" },
            { value: "alto", label: "Alto" },
            { value: "medio", label: "Médio" },
          ]}
          className="w-52"
        />
      </div>

      {riskyFiltered.length === 0 && !riskyLoading ? (
        <EmptyState
          title="Nenhuma oportunidade em risco"
          description="Nenhum negócio aberto atingiu severidade média ou acima com os filtros atuais."
        />
      ) : (
        riskyFilteredBody
      )}
    </div>
  );

  /**
   * Seleção em lote (doc 14 Fase 5 escopo 5). Trabalha sobre os itens do grupo aberto, e a
   * ação é executada item a item pelo backend, que reporta cada falha — lote que falha em
   * silêncio destrói a confiança na tela inteira.
   */
  function toggleIssueSelection(entityId: string, selected: boolean) {
    setSelectedIssueIds((previous) =>
      selected ? [...previous, entityId] : previous.filter((id) => id !== entityId),
    );
  }

  async function runBulk(
    group: QualityIssueGroupDto,
    action: "criar_tarefa" | "atribuir_responsavel",
  ) {
    if (selectedIssueIds.length === 0) return;
    if (group.entity !== "opportunity" && group.entity !== "company") return;
    setBulkBusy(true);
    setBulkResult(null);
    setActionError(null);
    try {
      const result = await runBulkAction({
        action,
        entity: group.entity,
        entityIds: selectedIssueIds,
        taskTitle: action === "criar_tarefa" ? `Corrigir: ${group.label}` : undefined,
        assigneeUserId: action === "atribuir_responsavel" ? bulkAssignee || undefined : undefined,
      });
      setBulkResult(
        `${result.succeeded} de ${result.requested} concluído(s)` +
          (result.failed > 0
            ? ` · ${result.failed} falharam: ${result.results
                .filter((r) => !r.ok)
                .slice(0, 3)
                .map((r) => r.error)
                .join("; ")}`
            : ""),
      );
      setSelectedIssueIds([]);
      const refreshed = await getDataQuality();
      setQuality(refreshed);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Não foi possível executar a ação em lote.",
      );
    } finally {
      setBulkBusy(false);
    }
  }

  /**
   * "Qualidade dos dados" (doc 14 Fase 5 escopo 5). Cada problema é um grupo tipado com
   * severidade fixa (natureza do problema) e impacto financeiro somado do dado real. Os dois
   * sinais que a Fase 4 criou — CNPJ irregular e empresa nunca enriquecida — entram aqui.
   */
  const qualityTab = (
    <div className="flex flex-col gap-3">
      {actionError ? <InlineError message={actionError} /> : null}
      {bulkResult ? (
        <p className="rounded-lg border border-border bg-mist px-3 py-2 font-sans type-aux text-text">
          {bulkResult}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Problemas encontrados" value={String(quality.totalIssues)} />
        <StatTile
          label="Valor em oportunidades afetadas"
          value={formatCurrencyBRL(quality.distinctOpportunityImpact)}
        />
        <StatTile
          label="Alta severidade"
          value={String(
            (quality.countsBySeverity.critico ?? 0) + (quality.countsBySeverity.alto ?? 0),
          )}
        />
      </div>

      <p className="font-sans type-aux text-text-muted">
        O valor acima conta cada oportunidade uma única vez. O impacto exibido por problema soma
        separadamente: um mesmo negócio pode aparecer em mais de um problema, então somar as linhas
        dá mais do que o pipeline real.
      </p>

      <SectionCard title="Evolução no tempo">
        {trend && trend.available && trend.points.length > 1 ? (
          <LineChart
            data={trend.points.map((point) => ({
              category: new Date(`${point.capturedOn}T00:00:00Z`).toLocaleDateString("pt-BR", {
                day: "2-digit",
                month: "2-digit",
                timeZone: "UTC",
              }),
              semAcao: point.metrics.opportunitiesWithoutNextAction,
              irregulares: point.metrics.companiesIrregular,
              semTelefone: point.metrics.peopleWithoutPhone,
            }))}
            series={[
              { key: "semAcao", label: "Sem próxima ação" },
              { key: "irregulares", label: "CNPJ irregular" },
              { key: "semTelefone", label: "Sem telefone" },
            ]}
          />
        ) : (
          <p className="font-sans type-aux text-text-soft">
            {trend?.note ??
              "A série começa a acumular na primeira varredura diária — ainda não há histórico para comparar."}
          </p>
        )}
      </SectionCard>

      {quality.groups.length === 0 ? (
        <EmptyState
          title="Nenhum problema encontrado"
          description="Nenhuma lacuna de cadastro detectada nas verificações desta versão."
        />
      ) : (
        quality.groups.map((group) => (
          <SectionCard key={group.kind} bodyClassName="flex flex-col gap-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={SEVERITY_VARIANT[group.severity]}>
                    {SEVERITY_LABEL[group.severity]}
                  </Badge>
                  <h4 className="type-card-title text-text">
                    {group.label} ({group.count})
                  </h4>
                </div>
                <p className="mt-0.5 max-w-2xl font-sans type-aux text-text-soft">
                  {group.description}
                </p>
              </div>
              {group.financialImpact > 0 ? (
                <span className="whitespace-nowrap font-sans type-aux text-text-muted">
                  Impacto: {formatCurrencyBRL(group.financialImpact)}
                </span>
              ) : null}
            </div>

            {group.bulkAction && podeAgirEmLote(group.bulkAction) ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                <span className="font-sans type-aux text-text-muted">
                  {selectedIssueIds.length} selecionado(s)
                </span>
                {group.bulkAction === "atribuir_responsavel" ? (
                  <Select
                    aria-label="Responsável para atribuir em lote"
                    value={bulkAssignee}
                    onValueChange={setBulkAssignee}
                    options={[
                      { value: "", label: "Escolher responsável…" },
                      ...users.map((user) => ({ value: user.id, label: user.name })),
                    ]}
                    className="w-56"
                  />
                ) : null}
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={bulkBusy || selectedIssueIds.length === 0}
                  onClick={() => void runBulk(group, group.bulkAction!)}
                >
                  {group.bulkAction === "criar_tarefa"
                    ? "Criar tarefa para os selecionados"
                    : "Atribuir responsável aos selecionados"}
                </Button>
              </div>
            ) : null}

            {/*
              doc 19 Fase 7: `gap-1` (4px) entre linhas selecionáveis deixava o alvo de cada
              caixa de seleção com 20px de espaço livre em volta — abaixo dos 24px do WCAG
              2.5.8. Esta é a maior concentração de alvo pequeno do produto: 46 controles
              abaixo de 24px numa aba só.
            */}
            <ul className="flex flex-col gap-2">
              {group.items.slice(0, 25).map((item) => (
                <li key={`${group.kind}-${item.entityId}`} className="flex items-center gap-2">
                  {group.bulkAction && podeAgirEmLote(group.bulkAction) ? (
                    <input
                      type="checkbox"
                      className="h-6 w-6 flex-shrink-0 cursor-pointer"
                      aria-label={`Selecionar ${item.entityLabel}`}
                      checked={selectedIssueIds.includes(item.entityId)}
                      onChange={(event) =>
                        toggleIssueSelection(item.entityId, event.target.checked)
                      }
                    />
                  ) : null}
                  <button
                    type="button"
                    className="-my-1 inline-flex min-h-6 items-center truncate py-1 text-left font-sans text-xs text-accent hover:underline"
                    onClick={() => {
                      if (group.entity === "opportunity") {
                        void navigate({
                          to: "/app/opportunities/$opportunityId",
                          params: { opportunityId: item.entityId },
                        });
                      } else if (group.entity === "company") {
                        void navigate({
                          to: "/app/companies/$companyId",
                          params: { companyId: item.entityId },
                        });
                      }
                    }}
                  >
                    {item.entityLabel}
                  </button>
                  {item.contextLabel ? (
                    <span className="truncate font-sans type-aux text-text-muted">
                      {item.contextLabel}
                    </span>
                  ) : null}
                  <span className="ml-auto whitespace-nowrap font-sans type-aux text-text-muted">
                    {item.ownerName ?? "sem responsável"}
                    {item.financialImpact ? ` · ${formatCurrencyBRL(item.financialImpact)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
            {group.count > 25 ? (
              <p className="font-sans type-aux text-text-muted">Mostrando 25 de {group.count}.</p>
            ) : null}
          </SectionCard>
        ))
      )}
    </div>
  );

  const winRateColumns: ColumnDef<WinRateBucketDto>[] = [
    { id: "nome", header: "Vendedor/origem", accessorFn: (b) => b.label },
    { id: "ganhas", header: "Ganhas", accessorFn: (b) => b.won, meta: { align: "right" } },
    { id: "perdidas", header: "Perdidas", accessorFn: (b) => b.lost, meta: { align: "right" } },
    {
      id: "taxa",
      header: "Taxa de vitória",
      accessorFn: (b) => b.winRate,
      meta: { align: "right" },
      cell: ({ getValue }) => formatPercent(getValue<number>()),
    },
  ];

  const closingTab = !closing ? (
    <SkeletonStack widths={["30%", "70%"]} />
  ) : (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="De" htmlFor="closing-period-start">
          <Input
            id="closing-period-start"
            type="date"
            value={closingPeriodStart}
            onChange={(e) => setClosingPeriodStart(e.target.value)}
          />
        </Field>
        <Field label="Até" htmlFor="closing-period-end">
          <Input
            id="closing-period-end"
            type="date"
            value={closingPeriodEnd}
            onChange={(e) => setClosingPeriodEnd(e.target.value)}
          />
        </Field>
        {closingPeriodStart || closingPeriodEnd ? (
          <Button
            type="button"
            variant="secondary"
            className="px-3 py-1.5 type-button"
            onClick={() => {
              setClosingPeriodStart("");
              setClosingPeriodEnd("");
            }}
          >
            Limpar período (ver geral)
          </Button>
        ) : null}
      </div>
      {closingLoading ? (
        <SkeletonStack widths={["30%", "70%"]} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Taxa de vitória" value={formatPercent(closing.winRate)} />
            <StatTile
              label="Ganhas / Perdidas"
              value={`${closing.wonCount} / ${closing.lostCount}`}
            />
            <StatTile label="Ciclo médio (ganhas)" value={formatDays(closing.avgCycleDaysWon)} />
            <StatTile label="Ciclo médio (perdidas)" value={formatDays(closing.avgCycleDaysLost)} />
          </div>
          {closing.winRateBySeller.length === 0 ? (
            <EmptyState
              title="Nenhuma oportunidade fechada"
              description="Ainda não há oportunidades ganhas ou perdidas neste período."
            />
          ) : (
            <div className="flex flex-col gap-3">
              <SectionCard title="Taxa de vitória por vendedor">
                <DataTable
                  columns={winRateColumns}
                  data={closing.winRateBySeller}
                  getRowId={(b) => b.key}
                  caption="Taxa de vitória por vendedor"
                />
              </SectionCard>
              <SectionCard title="Taxa de vitória por origem">
                <DataTable
                  columns={winRateColumns}
                  data={comRotuloDeOrigem(closing.winRateByOrigin)}
                  getRowId={(b) => b.key}
                  caption="Taxa de vitória por origem"
                />
              </SectionCard>
              <SectionCard title="Motivo de perda agregado">
                {closing.lossReasons.length === 0 ? (
                  <p className="font-sans type-aux text-text-muted">
                    Nenhuma oportunidade perdida neste período.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {closing.lossReasons.map((r) => (
                      <li
                        key={r.reason}
                        className="flex items-center justify-between font-sans type-aux text-text"
                      >
                        <span>{r.reason}</span>
                        <span className="text-text-muted">{r.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            </div>
          )}
        </>
      )}
    </div>
  );

  /**
   * Metas multi-métrica (doc 14 Fase 5 escopo 4, D22). A tabela deixou de ser "meta em reais":
   * cada linha traz a métrica, o valor real apurado NA UNIDADE dela e o atingimento já
   * corrigido pela direção — em "ciclo de venda", 150% significa fechar mais rápido que a meta,
   * não mais devagar.
   */
  const forecastColumns: ColumnDef<ForecastDto>[] = [
    {
      id: "metrica",
      header: "Métrica",
      accessorFn: (f) => f.metricLabel,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-medium text-text">{row.original.metricLabel}</span>
          <span className="type-aux text-text-muted">
            {row.original.direction === "menor_melhor" ? "menor é melhor" : "maior é melhor"}
            {row.original.source === "pessoal" ? " · meta pessoal" : ""}
            {row.original.label ? ` · ${semDataIso(row.original.label)}` : ""}
          </span>
        </div>
      ),
    },
    {
      id: "alvo",
      header: "Alvo",
      accessorFn: (f) => f.targetName,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span>{row.original.targetName}</span>
          <span className="type-aux text-text-muted">
            {TARGET_TYPE_LABEL[row.original.targetType]}
            {row.original.parentTargetId ? " · em cascata" : ""}
          </span>
        </div>
      ),
    },
    {
      id: "periodo",
      header: "Período",
      accessorFn: (f) => `${formatCloseDate(f.periodStart)} – ${formatCloseDate(f.periodEnd)}`,
    },
    {
      id: "meta",
      header: "Meta",
      accessorFn: (f) => f.targetValue,
      meta: { align: "right" },
      cell: ({ row }) => formatMetricValue(row.original.targetValue, row.original.unit),
    },
    {
      id: "real",
      header: "Real",
      accessorFn: (f) => f.actualValue ?? -1,
      meta: { align: "right" },
      cell: ({ row }) =>
        row.original.actualValue === null ? (
          <span className="text-text-muted">sem dado</span>
        ) : (
          formatMetricValue(row.original.actualValue, row.original.unit)
        ),
    },
    {
      id: "atingimento",
      header: "Atingimento",
      accessorFn: (f) => f.attainmentRatio ?? -1,
      meta: { align: "right" },
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-1.5">
          <span>{formatPercent(row.original.attainmentRatio)}</span>
          <Badge variant={TARGET_STATUS_VARIANT[row.original.status]}>
            {TARGET_STATUS_LABEL[row.original.status]}
          </Badge>
        </div>
      ),
    },
    {
      id: "cascata",
      header: "Distribuído",
      accessorFn: (f) => f.allocatedToChildren ?? -1,
      meta: { align: "right" },
      cell: ({ row }) => {
        const target = row.original;
        if (target.childrenCount === 0) return <span className="text-text-muted">—</span>;
        if (!target.additive) {
          return (
            <span className="type-aux text-text-muted">
              {target.childrenCount} meta(s) abaixo · não somável
            </span>
          );
        }
        return (
          <div className="flex flex-col items-end">
            <span>{formatMetricValue(target.allocatedToChildren ?? 0, target.unit)}</span>
            <span
              className={
                target.overAllocated
                  ? "text-xs font-medium text-danger"
                  : "type-aux text-text-muted"
              }
            >
              {target.overAllocated
                ? `${formatMetricValue(Math.abs(target.unallocated ?? 0), target.unit)} além da meta`
                : `${formatMetricValue(target.unallocated ?? 0, target.unit)} a alocar`}
            </span>
          </div>
        );
      },
    },
    {
      id: "acoes",
      header: "",
      accessorFn: () => "",
      cell: ({ row }) =>
        podeRemoverMeta(row.original) ? (
          <span className="flex justify-end gap-1.5">
            <Button
              type="button"
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => setMetaEmEdicao(row.original)}
            >
              Editar
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() =>
                void deleteSalesTarget(row.original.id)
                  .then(() => reloadForecast())
                  .catch((err) =>
                    setTargetActionError(
                      err instanceof ApiError ? err.message : "Não foi possível remover a meta.",
                    ),
                  )
              }
            >
              Remover
            </Button>
          </span>
        ) : null,
    },
  ];

  const leaderTargets = forecast.filter((target) => target.source === "lider");
  const personalTargets = forecast.filter((target) => target.source === "pessoal");

  const forecastTab = (
    <div className="flex flex-col gap-3">
      {metaEmEdicao ? (
        <EditarMetaDialog
          meta={{
            id: metaEmEdicao.id,
            targetValue: metaEmEdicao.targetValue,
            label: metaEmEdicao.label ?? "",
          }}
          onFechar={() => setMetaEmEdicao(null)}
          onSalvo={() => void reloadForecast()}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl font-sans type-aux text-text-muted">
          Metas em quatro grupos (resultado, atividade, pipeline e qualidade), apuradas nos
          registros. Métricas de foto do agora (pipeline aberto, sem próxima ação) comparam o estado
          atual, não o acumulado do período.
        </p>
        <CreateSalesTargetDialog
          users={users}
          teams={teams}
          existingTargets={forecast}
          onCreated={() => void reloadForecast()}
        />
      </div>
      {targetActionError ? <InlineError message={targetActionError} /> : null}

      {leaderTargets.length === 0 ? (
        <EmptyState
          title={
            verTodas ? "Nenhuma meta da organização cadastrada" : "Você não tem meta cadastrada"
          }
          description={
            verTodas
              ? "Cadastre metas de receita, atividade, pipeline ou qualidade para acompanhar o atingimento."
              : podeEscrever || podeGerirMetas
                ? "Cadastre a sua meta de receita, atividade, pipeline ou qualidade para acompanhar o atingimento."
                : "Quando a liderança cadastrar uma meta para você, ela aparece aqui."
          }
        />
      ) : (
        <DataTable
          columns={forecastColumns}
          data={leaderTargets}
          getRowId={(f) => f.id}
          caption={
            verTodas ? "Metas da organização, equipes e vendedores" : "Metas atribuídas a você"
          }
        />
      )}

      <SectionCard title="Minhas metas pessoais">
        <p className="mb-2 font-sans type-aux text-text-soft">
          A liderança também vê, só você altera, e ficam fora do forecast oficial. Aparecem também
          como indicadores no Meu Dia.
        </p>
        {personalTargets.length === 0 ? (
          <p className="font-sans type-aux text-text-muted">
            Você ainda não definiu nenhuma meta pessoal.
          </p>
        ) : (
          <DataTable
            columns={forecastColumns}
            data={personalTargets}
            getRowId={(f) => f.id}
            caption="Metas pessoais"
          />
        )}
      </SectionCard>
    </div>
  );

  const sellerActivityColumns: ColumnDef<SellerActivityDto>[] = [
    { id: "vendedor", header: "Vendedor", accessorFn: (s) => s.sellerName },
    {
      id: "reunioes",
      header: "Reuniões",
      accessorFn: (s) => s.meetingsCount,
      meta: { align: "right" },
    },
    {
      id: "tarefas",
      header: "Tarefas concluídas",
      accessorFn: (s) => s.tasksCompletedCount,
      meta: { align: "right" },
    },
    {
      id: "comunicacoes",
      header: "Comunicações",
      accessorFn: (s) => s.communicationsCount,
      meta: { align: "right" },
    },
  ];

  let sellerActivityBody: ReactNode;
  if (sellerActivityLoading) {
    sellerActivityBody = <SkeletonStack widths={["30%", "70%"]} />;
  } else if (sellerActivity.length === 0) {
    sellerActivityBody = (
      <EmptyState
        title="Nenhuma atividade neste período"
        description="Nenhum vendedor teve reunião, tarefa concluída ou comunicação registrada no período selecionado."
      />
    );
  } else {
    sellerActivityBody = (
      <DataTable
        columns={sellerActivityColumns}
        data={sellerActivity}
        getRowId={(s) => s.sellerId}
        caption="Atividade por vendedor"
      />
    );
  }

  const sellerActivityTab = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="De" htmlFor="seller-period-start">
          <Input
            id="seller-period-start"
            type="date"
            value={sellerPeriodStart}
            onChange={(e) => setSellerPeriodStart(e.target.value)}
          />
        </Field>
        <Field label="Até" htmlFor="seller-period-end">
          <Input
            id="seller-period-end"
            type="date"
            value={sellerPeriodEnd}
            onChange={(e) => setSellerPeriodEnd(e.target.value)}
          />
        </Field>
      </div>
      {sellerActivityBody}
    </div>
  );

  const leadOriginColumns: ColumnDef<LeadOriginPerformanceDto>[] = [
    { id: "origem", header: "Origem", accessorFn: (o) => opportunityOriginLabel(o.origin) },
    { id: "leads", header: "Leads", accessorFn: (o) => o.leadsCount, meta: { align: "right" } },
    {
      id: "convertidos",
      header: "Convertidos",
      accessorFn: (o) => o.convertedCount,
      meta: { align: "right" },
    },
    {
      id: "taxa",
      header: "Taxa de conversão",
      accessorFn: (o) => o.conversionRate,
      meta: { align: "right" },
      cell: ({ getValue }) => formatPercent(getValue<number>()),
    },
    { id: "ganhos", header: "Ganhos", accessorFn: (o) => o.wonCount, meta: { align: "right" } },
    {
      id: "receita",
      header: "Receita ganha",
      accessorFn: (o) => o.wonValue,
      meta: { align: "right" },
      cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()),
    },
  ];

  const leadOriginDistribution = leadOrigin.map((o) => ({
    key: o.origin,
    label: opportunityOriginLabel(o.origin),
    value: o.leadsCount,
  }));

  const leadOriginTab =
    leadOrigin.length === 0 ? (
      <EmptyState
        title="Nenhum lead cadastrado"
        description="Cadastre leads com origem para ver a performance por canal."
      />
    ) : (
      <div className="flex flex-col gap-4">
        <SectionCard title="Leads por origem">
          <DistributionPieChart slices={leadOriginDistribution} />
        </SectionCard>
        <DataTable
          columns={leadOriginColumns}
          data={leadOrigin}
          getRowId={(o) => o.origin}
          caption="Origem de lead → performance"
        />
      </div>
    );

  return (
    <div className={PAGE_FRAME}>
      {avisoDeBlocosIndisponiveis ? (
        <InlineError message={avisoDeBlocosIndisponiveis} variant="banner" />
      ) : null}
      <Tabs
        ariaLabel="Seções de Relatórios"
        value={activeTab}
        onValueChange={handleTabChange}
        items={[
          {
            value: "visao-geral",
            label: "Visão geral",
            icon: <LayoutDashboard />,
            content: overviewTab,
          },
          {
            value: "pipeline-risco",
            label: "Pipeline em risco",
            icon: <AlertTriangle />,
            content: riskTab,
          },
          {
            value: "qualidade-dados",
            label: "Qualidade dos dados",
            icon: <ShieldCheck />,
            content: qualityTab,
          },
          {
            value: "metricas-fechamento",
            label: "Métricas de fechamento",
            icon: <BarChart3 />,
            content: closingTab,
          },
          {
            value: "metas-forecast",
            label: "Metas e forecast",
            icon: <Target />,
            content: forecastTab,
          },
          {
            value: "atividade-vendedor",
            label: "Atividade por vendedor",
            icon: <UserCheck />,
            content: sellerActivityTab,
          },
          {
            value: "origem-lead",
            label: "Origem de leads",
            icon: <Compass />,
            content: leadOriginTab,
          },
          {
            // F4 do doc 16 (D21): o KPI que a trilha de valor torna possível. Fica em Relatórios, e
            // não na oportunidade, porque a pergunta que ele responde é sobre o TIME — a trilha de
            // uma oportunidade só conta a história dela.
            value: "estimativa-realidade",
            label: "Estimativa × realidade",
            icon: <Scale />,
            content: <ValueAccuracyTab />,
          },
          {
            value: "relatorio-manual",
            label: "Relatório manual",
            icon: <FileEdit />,
            content: <ManualReportsPanel />,
          },
        ]}
      />
    </div>
  );
}

/**
 * CRM-AUD2: todos os `GET /analytics/*` e `/report-definitions` desta tela exigem `reports.view`.
 * Sem a capacidade a tela diz isso em vez de pedir e levar 403; enquanto a sessão não chegou
 * não decide.
 */
export function ReportsPage() {
  const casca = useCasca(ShellDataContext);
  const podeVerRelatorios = useCapacidadeDaSessao("reports.view");
  // Sem a permissão resolvida a tela espera; se a sessão FALHOU, ela diz (antes ficava em branco).
  if (podeVerRelatorios === null) {
    // LOTE27: enquanto a sessão não responde, a tela diz que está carregando (era em branco).
    if (!casca?.indisponivel) {
      return (
        <div className="px-4 py-6 lg:px-6 lg:py-8" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      );
    }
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
          title="Seu perfil de acesso não inclui os Relatórios"
          description="Os relatórios da organização exigem a permissão de relatórios. Peça ao administrador."
        />
      </div>
    );
  }
  return <ReportsPageConteudo />;
}
