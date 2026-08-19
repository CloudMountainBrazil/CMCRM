import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  Badge,
  type BadgeVariant,
  Button,
  DataTable,
  Dialog,
  DistributionPieChart,
  EmptyState,
  Field,
  Input,
  LineChart,
  PipelineFunnelChart,
  Select,
  SkeletonStack,
  StatTile,
  Tabs,
} from "design-system";
import {
  getClosingMetrics,
  getDataQuality,
  getForecast,
  getHealthTrend,
  getMetricCatalog,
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
  type MetricDefinitionDto,
  type PipelineOverviewDto,
  type PipelineRiskDto,
  type PipelineRiskItemDto,
  type QualityIssueGroupDto,
  type RiskSeverity,
  type SellerActivityDto,
  type WinRateBucketDto,
} from "../../api/analytics.js";
import { ApiError } from "../../api/client.js";
import { ManualReportsPanel } from "./ManualReportsPanel.js";
import { createSalesTarget, deleteSalesTarget } from "../../api/sales-targets.js";
import {
  dateInputValueToIso,
  formatCloseDate,
  formatCurrencyBRL,
} from "../opportunities/format.js";
import { createTask } from "../../api/tasks.js";
import { listTeams, listUsers, type TeamDto, type UserDto } from "../../api/users-teams.js";
import { formatPercentFromRatio } from "../../shared/number.js";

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

function currentMonthRange(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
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
  { value: "estagio", label: "Por estágio" },
  { value: "origem", label: "Por origem do lead" },
  { value: "equipe", label: "Por equipe" },
  { value: "vendedor", label: "Por vendedor" },
] as const;
type DistributionDimension = (typeof DISTRIBUTION_DIMENSIONS)[number]["value"];

const TARGET_TYPE_OPTIONS = [
  { value: "organizacao", label: "Organização inteira" },
  { value: "equipe", label: "Equipe" },
  { value: "vendedor", label: "Vendedor" },
] as const;

const TARGET_TYPE_LABEL: Record<ForecastDto["targetType"], string> = {
  organizacao: "organização",
  equipe: "equipe",
  vendedor: "vendedor",
};

const TARGET_STATUS_LABEL: Record<ForecastDto["status"], string> = {
  atingida: "Atingida",
  no_caminho: "No caminho",
  em_risco: "Em risco",
  sem_dado: "Sem dado",
};

const TARGET_STATUS_VARIANT: Record<ForecastDto["status"], BadgeVariant> = {
  atingida: "success",
  no_caminho: "success",
  em_risco: "danger",
  sem_dado: "inactive",
};

const METRIC_GROUP_LABEL: Record<NonNullable<ForecastDto["metricGroup"]>, string> = {
  resultado: "Resultado",
  atividade: "Atividade (leading)",
  pipeline: "Pipeline",
  qualidade: "Qualidade",
};

/**
 * Formata o valor **na unidade da métrica** (doc 14 Fase 5 escopo 4). Formatar tudo como
 * moeda era possível quando toda meta era em reais; agora "18 reuniões" viraria "R$ 18,00".
 */
function formatMetricValue(value: number, unit: string): string {
  switch (unit) {
    case "BRL":
      return formatCurrencyBRL(value);
    case "percent":
      return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
    case "days":
      return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} d`;
    case "hours":
      return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
    default:
      return value.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
  }
}

const createTargetSchema = z.object({
  scope: z.enum(["organizacao", "equipe", "vendedor"]),
  targetId: z.string(),
  metricKey: z.string().min(1, "Escolha a métrica."),
  periodStart: z.string().min(1, "Informe a data inicial."),
  periodEnd: z.string().min(1, "Informe a data final."),
  targetValue: z.string().min(1, "Informe o valor da meta."),
  parentTargetId: z.string(),
  personal: z.boolean(),
});
type CreateTargetFormValues = z.infer<typeof createTargetSchema>;

/**
 * "+ Meta" (Fase 18 do doc 12, **generalizado na Fase 5 do doc 14**).
 *
 * Três coisas mudaram e cada uma tem uma razão de produto:
 * - **Métrica escolhível** entre os 4 grupos do catálogo, com a unidade e a direção vindas do
 *   backend (o formulário não deixa o usuário decidir que "ciclo de venda" é maior-melhor).
 * - **Alvo pode ser a organização inteira** — é o topo da cascata; sem ele não há de onde
 *   descer para equipe e vendedor.
 * - **Meta pessoal**: qualquer usuário cria para si. O backend força o alvo para o próprio
 *   usuário, então o formulário nem oferece escolher a pessoa.
 *
 * O botão continua visível para todos: quem não tem a capacidade `sales_targets.write` recebe
 * 403 real do backend ao salvar uma meta da organização (mesmo princípio de `OrgAdminGuard`) —
 * e continua podendo salvar a própria meta pessoal.
 */
function CreateSalesTargetDialog({
  users,
  teams,
  existingTargets,
  onCreated,
}: {
  users: UserDto[];
  teams: TeamDto[];
  existingTargets: ForecastDto[];
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<MetricDefinitionDto[]>([]);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateTargetFormValues>({
    resolver: zodResolver(createTargetSchema),
    defaultValues: {
      scope: "vendedor",
      targetId: "",
      metricKey: "receita_ganha",
      periodStart: "",
      periodEnd: "",
      targetValue: "",
      parentTargetId: "",
      personal: false,
    },
  });

  useEffect(() => {
    if (!open || metrics.length > 0) return;
    getMetricCatalog()
      .then(setMetrics)
      .catch(() => setError("Não foi possível carregar o catálogo de métricas."));
  }, [open, metrics.length]);

  const scope = watch("scope");
  const personal = watch("personal");
  const metricKey = watch("metricKey");
  const selectedMetric = metrics.find((metric) => metric.key === metricKey) ?? null;

  const targetValueLabel = selectedMetric
    ? `Valor da meta (${UNIT_LABEL[selectedMetric.unit]})`
    : "Valor da meta";

  const targetOptions =
    scope === "vendedor"
      ? users.map((u) => ({ value: u.id, label: u.name }))
      : teams.map((t) => ({ value: t.id, label: t.name }));

  /** Só metas de liderança da MESMA métrica, e nunca de vendedor, podem ser pai (o backend
   * aplica a mesma regra — aqui é só para não oferecer o que será recusado). */
  const parentOptions = existingTargets
    .filter(
      (target) =>
        target.source === "lider" &&
        target.metricKey === metricKey &&
        target.targetType !== "vendedor",
    )
    .map((target) => ({
      value: target.id,
      label: `${target.targetName} · ${formatMetricValue(target.targetValue, target.unit)}`,
    }));

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateTargetFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      await createSalesTarget({
        userId: !values.personal && values.scope === "vendedor" ? values.targetId : undefined,
        teamId: !values.personal && values.scope === "equipe" ? values.targetId : undefined,
        metricKey: values.metricKey,
        periodStart: dateInputValueToIso(values.periodStart)!,
        periodEnd: dateInputValueToIso(values.periodEnd)!,
        targetValue: Number(values.targetValue),
        parentTargetId: values.parentTargetId || undefined,
        source: values.personal ? "pessoal" : "lider",
      });
      onCreated();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível cadastrar a meta.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          + Meta
        </Button>
      }
      title="Nova meta"
      description="Meta de qualquer métrica do catálogo, para a organização, uma equipe, um vendedor — ou para você."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <label className="flex items-center gap-2 font-sans text-[13px] text-text">
          <input
            type="checkbox"
            checked={personal}
            onChange={(event) => setValue("personal", event.target.checked)}
          />
          Meta pessoal (só você vê, fora do forecast oficial)
        </label>

        {!personal ? (
          <>
            <Field label="Alvo" htmlFor="target-type">
              <Select
                id="target-type"
                value={scope}
                onValueChange={(value) => {
                  setValue("scope", value as CreateTargetFormValues["scope"]);
                  setValue("targetId", "");
                }}
                options={TARGET_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              />
            </Field>
            {scope !== "organizacao" ? (
              <Field
                label={scope === "vendedor" ? "Vendedor" : "Equipe"}
                htmlFor="target-id"
                error={Boolean(errors.targetId)}
                help={errors.targetId?.message}
              >
                <Select
                  id="target-id"
                  value={watch("targetId")}
                  onValueChange={(value) => setValue("targetId", value)}
                  options={targetOptions}
                />
              </Field>
            ) : null}
          </>
        ) : null}

        <Field
          label="Métrica"
          htmlFor="target-metric"
          error={Boolean(errors.metricKey)}
          help={selectedMetric?.sourceNote ?? errors.metricKey?.message}
        >
          <Select
            id="target-metric"
            value={metricKey}
            onValueChange={(value) => setValue("metricKey", value)}
            options={metrics.map((metric) => ({
              value: metric.key,
              label: `${METRIC_GROUP_LABEL[metric.group]} · ${metric.label}${metric.direction === "menor_melhor" ? " (menor é melhor)" : ""}`,
            }))}
          />
        </Field>

        {!personal && parentOptions.length > 0 ? (
          <Field
            label="Meta superior (cascata)"
            htmlFor="target-parent"
            help="Opcional. Pendura esta meta abaixo de outra da mesma métrica para acompanhar quanto já foi distribuído."
          >
            <Select
              id="target-parent"
              value={watch("parentTargetId")}
              onValueChange={(value) => setValue("parentTargetId", value)}
              options={[{ value: "", label: "Sem meta superior" }, ...parentOptions]}
            />
          </Field>
        ) : null}

        <Field
          label="Início do período"
          htmlFor="target-period-start"
          error={Boolean(errors.periodStart)}
          help={errors.periodStart?.message}
        >
          <Input id="target-period-start" type="date" {...register("periodStart")} />
        </Field>
        <Field
          label="Fim do período"
          htmlFor="target-period-end"
          error={Boolean(errors.periodEnd)}
          help={errors.periodEnd?.message}
        >
          <Input id="target-period-end" type="date" {...register("periodEnd")} />
        </Field>
        <Field
          label={targetValueLabel}
          htmlFor="target-amount"
          error={Boolean(errors.targetValue)}
          help={errors.targetValue?.message}
        >
          <Input
            id="target-amount"
            type="number"
            min="0"
            step="0.01"
            {...register("targetValue")}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Cadastrando…" : "Cadastrar meta"}
        </Button>
      </form>
    </Dialog>
  );
}

const UNIT_LABEL: Record<MetricDefinitionDto["unit"], string> = {
  BRL: "R$",
  count: "quantidade",
  percent: "%",
  days: "dias",
  hours: "horas",
};

/**
 * `/app/reports` (doc 10 §3 Fase 11) — porta a estrutura de 3 abas de
 * `prototype/apps/web/src/pages/reports/ReportsPage.tsx`, agora consumindo os 3 endpoints
 * reais de `analytics` (`api/analytics.ts`), sem nenhum KPI hardcoded. "Criar ação ao
 * vendedor" cria uma tarefa real (`api/tasks.ts`, mesma função da Fase 4), não mais um objeto
 * `Task` fictício em `useState` como no protótipo.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc40 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function ReportsPage() {
  const navigate = useNavigate();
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

  // Grupo 3 "Atividade por vendedor".
  const defaultSellerRange = currentMonthRange();
  const [sellerActivity, setSellerActivity] = useState<SellerActivityDto[]>([]);
  const [sellerPeriodStart, setSellerPeriodStart] = useState(defaultSellerRange.start);
  const [sellerPeriodEnd, setSellerPeriodEnd] = useState(defaultSellerRange.end);
  const [sellerActivityLoading, setSellerActivityLoading] = useState(false);

  // Grupo 4 "Origem de lead → performance".
  const [leadOrigin, setLeadOrigin] = useState<LeadOriginPerformanceDto[]>([]);

  function reloadForecast() {
    return getForecast()
      .then(setForecast)
      .catch((err) =>
        setTargetActionError(
          err instanceof ApiError ? err.message : "Não foi possível carregar metas de vendas.",
        ),
      );
  }

  useEffect(() => {
    Promise.all([
      getPipelineOverview(),
      getPipelineRisk(),
      getDataQuality(),
      listTeams(),
      listUsers(),
      getClosingMetrics(),
      getForecast(),
      getSellerActivity(defaultSellerRange.start, defaultSellerRange.end),
      getLeadOriginPerformance(),
      getHealthTrend(30),
    ])
      .then(
        ([
          overviewDto,
          riskyList,
          qualityDto,
          teamsList,
          usersList,
          closingDto,
          forecastList,
          sellerActivityList,
          leadOriginList,
          trendDto,
        ]) => {
          setOverview(overviewDto);
          setRisky(riskyList);
          setQuality(qualityDto);
          setTeams(teamsList);
          setUsers(usersList);
          setClosing(closingDto);
          setForecast(forecastList);
          setSellerActivity(sellerActivityList);
          setLeadOrigin(leadOriginList);
          setTrend(trendDto);
        },
      )
      .catch((err) =>
        setError(
          err instanceof ApiError ? err.message : "Não foi possível carregar os relatórios.",
        ),
      )
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- carga inicial única, mesmo padrão do efeito de `overview`/`risky`/`quality` acima.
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

  if (loading) {
    return (
      <div className="flex flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (error || !overview || !quality) {
    return (
      <div className="px-6 py-8">
        <InlineError
          message={error ?? "Não foi possível carregar os relatórios."}
          className="text-xs"
        />
      </div>
    );
  }

  const riskyFiltered = risky?.items ?? [];

  async function handleCreateTaskForOwner(opportunity: PipelineRiskItemDto) {
    setActionError(null);
    try {
      await createTask({
        title: `Tarefa — ${opportunity.name}`,
        assigneeUserId: opportunity.ownerUserId ?? undefined,
        companyId: opportunity.companyId,
        opportunityId: opportunity.id,
        priority: "media",
        dueAt: new Date().toISOString(),
        origin: "manual",
      });
      setCreatedTaskFor((current) => new Set(current).add(opportunity.id));
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Não foi possível criar a tarefa.");
    }
  }

  const distributionSlicesByDimension: Record<
    DistributionDimension,
    PipelineOverviewDto["distributionByStage"]
  > = {
    estagio: overview.distributionByStage,
    origem: overview.distributionByOrigin,
    equipe: overview.distributionByTeam,
    vendedor: overview.distributionBySeller,
  };
  const hasAnyDistribution = DISTRIBUTION_DIMENSIONS.some(
    (d) => distributionSlicesByDimension[d.value].length > 0,
  );

  const overviewTab = (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Pipeline aberto" value={formatCurrencyBRL(overview.openPipelineValue)} />
        <StatTile label="Ganho (etapa Ganha)" value={formatCurrencyBRL(overview.wonValue)} />
        <StatTile label="Oportunidades em risco" value={String(overview.riskyOpportunitiesCount)} />
        <StatTile label="Tarefas atrasadas" value={String(overview.overdueTasksCount)} />
      </div>
      <p className="font-sans text-xs text-text-muted">
        {overview.openOpportunitiesCount} oportunidades abertas em {overview.companiesCount}{" "}
        empresas cadastradas.
      </p>
      {overview.funnel.length > 0 ? (
        <div className="rounded-ds border border-border bg-surface px-4 py-4">
          <h3 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Funil de conversão
          </h3>
          <PipelineFunnelChart stages={overview.funnel} />
        </div>
      ) : null}
      {hasAnyDistribution ? (
        <div className="rounded-ds border border-border bg-surface px-4 py-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Distribuição do pipeline aberto
            </h3>
            <Select
              aria-label="Dimensão da distribuição"
              value={distributionDimension}
              onValueChange={(v) => setDistributionDimension(v as DistributionDimension)}
              options={DISTRIBUTION_DIMENSIONS.map((d) => ({ value: d.value, label: d.label }))}
              className="w-48"
            />
          </div>
          {distributionSlicesByDimension[distributionDimension].length > 0 ? (
            <DistributionPieChart slices={distributionSlicesByDimension[distributionDimension]} />
          ) : (
            <p className="font-sans text-xs text-text-muted">
              Sem oportunidades abertas com dado suficiente nesta dimensão.
            </p>
          )}
        </div>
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
      cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()),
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
      accessorFn: (o) => o.factors.map((f) => f.label).join(", "),
      cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
    },
    {
      id: "acoes",
      header: "",
      accessorFn: () => "",
      cell: ({ row }) =>
        createdTaskFor.has(row.original.id) ? (
          <span className="font-sans text-[11px] text-success">Tarefa criada</span>
        ) : (
          <Button
            variant="secondary"
            className="h-7 px-2.5 text-xs"
            onClick={() => void handleCreateTaskForOwner(row.original)}
          >
            Criar ação ao vendedor
          </Button>
        ),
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
          <StatTile label="Valor em risco" value={formatCurrencyBRL(risky.totalValueAtRisk)} />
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
        <p className="rounded-ds border border-border bg-surface px-4 py-2.5 font-sans text-[12px] text-text-soft">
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
        <p className="rounded-ds border border-border bg-mist px-3 py-2 font-sans text-[12px] text-text">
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

      <p className="font-sans text-[11.5px] text-text-muted">
        O valor acima conta cada oportunidade uma única vez. O impacto exibido por problema soma
        separadamente: um mesmo negócio pode aparecer em mais de um problema, então somar as linhas
        dá mais do que o pipeline real.
      </p>

      <section className="rounded-ds border border-border bg-surface px-4 py-3">
        <h3 className="mb-2 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Evolução no tempo
        </h3>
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
          <p className="font-sans text-[12px] text-text-soft">
            {trend?.note ??
              "A série começa a acumular na primeira varredura diária — ainda não há histórico para comparar."}
          </p>
        )}
      </section>

      {quality.groups.length === 0 ? (
        <EmptyState
          title="Nenhum problema encontrado"
          description="Nenhuma lacuna de cadastro detectada nas verificações desta versão."
        />
      ) : (
        quality.groups.map((group) => (
          <div
            key={group.kind}
            className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={SEVERITY_VARIANT[group.severity]}>
                    {SEVERITY_LABEL[group.severity]}
                  </Badge>
                  <h4 className="font-sans text-[13px] font-semibold text-text">
                    {group.label} ({group.count})
                  </h4>
                </div>
                <p className="mt-0.5 max-w-2xl font-sans text-[12px] text-text-soft">
                  {group.description}
                </p>
              </div>
              {group.financialImpact > 0 ? (
                <span className="whitespace-nowrap font-sans text-[12px] text-text-muted">
                  Impacto: {formatCurrencyBRL(group.financialImpact)}
                </span>
              ) : null}
            </div>

            {group.bulkAction ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                <span className="font-sans text-[11.5px] text-text-muted">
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
                  className="h-7 px-2.5 text-xs"
                  disabled={bulkBusy || selectedIssueIds.length === 0}
                  onClick={() => void runBulk(group, group.bulkAction!)}
                >
                  {group.bulkAction === "criar_tarefa"
                    ? "Criar tarefa para os selecionados"
                    : "Atribuir responsável aos selecionados"}
                </Button>
              </div>
            ) : null}

            <ul className="flex flex-col gap-1">
              {group.items.slice(0, 25).map((item) => (
                <li key={`${group.kind}-${item.entityId}`} className="flex items-center gap-2">
                  {group.bulkAction ? (
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${item.entityLabel}`}
                      checked={selectedIssueIds.includes(item.entityId)}
                      onChange={(event) =>
                        toggleIssueSelection(item.entityId, event.target.checked)
                      }
                    />
                  ) : null}
                  <button
                    type="button"
                    className="truncate text-left font-sans text-xs text-accent hover:underline"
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
                    <span className="truncate font-sans text-[11px] text-text-muted">
                      {item.contextLabel}
                    </span>
                  ) : null}
                  <span className="ml-auto whitespace-nowrap font-sans text-[11px] text-text-muted">
                    {item.ownerName ?? "sem responsável"}
                    {item.financialImpact ? ` · ${formatCurrencyBRL(item.financialImpact)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
            {group.count > 25 ? (
              <p className="font-sans text-[11px] text-text-muted">
                Mostrando 25 de {group.count}.
              </p>
            ) : null}
          </div>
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
            className="h-9 px-3 text-xs"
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
              <div className="rounded-ds border border-border bg-surface px-4 py-4">
                <h3 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Taxa de vitória por vendedor
                </h3>
                <DataTable
                  columns={winRateColumns}
                  data={closing.winRateBySeller}
                  getRowId={(b) => b.key}
                  caption="Taxa de vitória por vendedor"
                />
              </div>
              <div className="rounded-ds border border-border bg-surface px-4 py-4">
                <h3 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Taxa de vitória por origem
                </h3>
                <DataTable
                  columns={winRateColumns}
                  data={closing.winRateByOrigin}
                  getRowId={(b) => b.key}
                  caption="Taxa de vitória por origem"
                />
              </div>
              <div className="rounded-ds border border-border bg-surface px-4 py-4">
                <h3 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Motivo de perda agregado
                </h3>
                {closing.lossReasons.length === 0 ? (
                  <p className="font-sans text-xs text-text-muted">
                    Nenhuma oportunidade perdida neste período.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {closing.lossReasons.map((r) => (
                      <li
                        key={r.reason}
                        className="flex items-center justify-between font-sans text-xs text-text"
                      >
                        <span>{r.reason}</span>
                        <span className="text-text-muted">{r.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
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
          <span className="text-[11px] text-text-muted">
            {row.original.direction === "menor_melhor" ? "menor é melhor" : "maior é melhor"}
            {row.original.source === "pessoal" ? " · meta pessoal" : ""}
            {row.original.label ? ` · ${row.original.label}` : ""}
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
          <span className="text-[11px] text-text-muted">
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
            <span className="text-[11px] text-text-muted">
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
                  ? "text-[11px] font-medium text-danger"
                  : "text-[11px] text-text-muted"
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
      cell: ({ row }) => (
        <Button
          type="button"
          variant="secondary"
          className="h-7 px-2.5 text-xs"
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
      ),
    },
  ];

  const leaderTargets = forecast.filter((target) => target.source === "lider");
  const personalTargets = forecast.filter((target) => target.source === "pessoal");

  const forecastTab = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl font-sans text-xs text-text-muted">
          Metas em quatro grupos (resultado, atividade, pipeline e qualidade), apuradas no dado
          real. Métricas de foto do agora (pipeline aberto, sem próxima ação) comparam o estado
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
          title="Nenhuma meta da organização cadastrada"
          description="Cadastre metas de receita, atividade, pipeline ou qualidade para acompanhar o atingimento real."
        />
      ) : (
        <DataTable
          columns={forecastColumns}
          data={leaderTargets}
          getRowId={(f) => f.id}
          caption="Metas da organização, equipes e vendedores"
        />
      )}

      <section className="rounded-ds border border-border bg-surface px-4 py-3">
        <h3 className="mb-1 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Minhas metas pessoais
        </h3>
        <p className="mb-2 font-sans text-[12px] text-text-soft">
          Visíveis só para você e fora do forecast oficial. Aparecem também como indicadores no Meu
          Dia.
        </p>
        {personalTargets.length === 0 ? (
          <p className="font-sans text-[12px] text-text-muted">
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
      </section>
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
    { id: "origem", header: "Origem", accessorFn: (o) => o.origin },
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
    label: o.origin,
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
        <div className="rounded-ds border border-border bg-surface px-4 py-4">
          <h3 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Leads por origem
          </h3>
          <DistributionPieChart slices={leadOriginDistribution} />
        </div>
        <DataTable
          columns={leadOriginColumns}
          data={leadOrigin}
          getRowId={(o) => o.origin}
          caption="Origem de lead → performance"
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Relatórios</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          Visão consolidada de pipeline e qualidade de dados, calculada ao vivo a partir dos
          registros reais.
        </p>
      </div>
      <Tabs
        ariaLabel="Seções de Relatórios"
        value={activeTab}
        onValueChange={handleTabChange}
        items={[
          { value: "visao-geral", label: "Visão geral", content: overviewTab },
          { value: "pipeline-risco", label: "Pipeline em risco", content: riskTab },
          { value: "qualidade-dados", label: "Qualidade dos dados", content: qualityTab },
          { value: "metricas-fechamento", label: "Métricas de fechamento", content: closingTab },
          { value: "metas-forecast", label: "Metas e forecast", content: forecastTab },
          {
            value: "atividade-vendedor",
            label: "Atividade por vendedor",
            content: sellerActivityTab,
          },
          { value: "origem-lead", label: "Origem de leads", content: leadOriginTab },
          { value: "relatorio-manual", label: "Relatório manual", content: <ManualReportsPanel /> },
        ]}
      />
    </div>
  );
}
