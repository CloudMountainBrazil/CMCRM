import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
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
  getLeadOriginPerformance,
  getPipelineOverview,
  getPipelineRisk,
  getSellerActivity,
  type ClosingMetricsDto,
  type DataQualityDto,
  type ForecastDto,
  type LeadOriginPerformanceDto,
  type OpportunityRiskLevel,
  type PipelineOverviewDto,
  type PipelineRiskItemDto,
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

const ALL_TEAMS_FILTER = "todas";

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${(value * 100).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%`;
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

const RISK_VARIANT: Record<OpportunityRiskLevel, BadgeVariant> = {
  alto: "danger",
  atencao: "warning",
  baixo: "inactive",
};
const RISK_LABEL: Record<OpportunityRiskLevel, string> = {
  alto: "Alto",
  atencao: "Atenção",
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

function IssueGroup({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {title} ({count})
      </h4>
      {count === 0 ? (
        <p className="font-sans text-xs text-success">Nenhum problema encontrado.</p>
      ) : (
        children
      )}
    </div>
  );
}

const TARGET_TYPE_OPTIONS = [
  { value: "vendedor", label: "Vendedor" },
  { value: "equipe", label: "Equipe" },
] as const;

const createTargetSchema = z.object({
  targetType: z.enum(["vendedor", "equipe"]),
  targetId: z.string().min(1, "Selecione o alvo."),
  periodStart: z.string().min(1, "Informe a data inicial."),
  periodEnd: z.string().min(1, "Informe a data final."),
  amount: z.string().min(1, "Informe o valor da meta."),
});
type CreateTargetFormValues = z.infer<typeof createTargetSchema>;

/**
 * "+ Meta" real (Fase 18, doc 12 §3, Grupo 2 "Metas e forecast") — cadastro restrito a
 * Administrador/Executivo Comercial pelo backend (`SalesTargetWriteGuard`). O botão fica
 * visível a todos (mesmo princípio já documentado em `OrgAdminGuard`: "usuário sem
 * permissão recebe 403 real do backend, não só esconder botão no frontend") — quem não tem
 * permissão vê o erro real ao tentar salvar.
 */
function CreateSalesTargetDialog({
  users,
  teams,
  onCreated,
}: {
  users: UserDto[];
  teams: TeamDto[];
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      targetType: "vendedor",
      targetId: "",
      periodStart: "",
      periodEnd: "",
      amount: "",
    },
  });
  const targetType = watch("targetType");
  const targetOptions =
    targetType === "vendedor"
      ? users.map((u) => ({ value: u.id, label: u.name }))
      : teams.map((t) => ({ value: t.id, label: t.name }));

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
        userId: values.targetType === "vendedor" ? values.targetId : undefined,
        teamId: values.targetType === "equipe" ? values.targetId : undefined,
        periodStart: dateInputValueToIso(values.periodStart)!,
        periodEnd: dateInputValueToIso(values.periodEnd)!,
        amount: Number(values.amount),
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
      title="Nova meta de vendas"
      description="Cadastra uma meta real (vendedor ou equipe, período livre)."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field label="Alvo" htmlFor="target-type">
          <Select
            id="target-type"
            value={targetType}
            onValueChange={(value) => {
              setValue("targetType", value as CreateTargetFormValues["targetType"]);
              setValue("targetId", "");
            }}
            options={TARGET_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
        </Field>
        <Field
          label={targetType === "vendedor" ? "Vendedor" : "Equipe"}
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
          label="Valor da meta (R$)"
          htmlFor="target-amount"
          error={Boolean(errors.amount)}
          help={errors.amount?.message}
        >
          <Input id="target-amount" type="number" min="0" step="0.01" {...register("amount")} />
        </Field>
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Cadastrando…" : "Cadastrar meta"}
        </Button>
      </form>
    </Dialog>
  );
}

/**
 * `/app/reports` (doc 10 §3 Fase 11) — porta a estrutura de 3 abas de
 * `prototype/apps/web/src/pages/reports/ReportsPage.tsx`, agora consumindo os 3 endpoints
 * reais de `analytics` (`api/analytics.ts`), sem nenhum KPI hardcoded. "Criar ação ao
 * vendedor" cria uma tarefa real (`api/tasks.ts`, mesma função da Fase 4), não mais um objeto
 * `Task` fictício em `useState` como no protótipo.
 */
export function ReportsPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<PipelineOverviewDto | null>(null);
  const [risky, setRisky] = useState<PipelineRiskItemDto[]>([]);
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

  useEffect(() => {
    if (loading) return;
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
    setRiskyLoading(true);
    getPipelineRisk(teamFilter === ALL_TEAMS_FILTER ? undefined : teamFilter)
      .then(setRisky)
      .catch((err) =>
        setActionError(
          err instanceof ApiError ? err.message : "Não foi possível filtrar por equipe.",
        ),
      )
      .finally(() => setRiskyLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só reage à troca de equipe, não ao carregamento inicial (já feito acima)
  }, [teamFilter]);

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
        <p className="font-sans text-xs text-danger">
          {error ?? "Não foi possível carregar os relatórios."}
        </p>
      </div>
    );
  }

  const riskyFiltered = risky;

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
      id: "risco",
      header: "Risco",
      accessorFn: (o) => o.riskLevel,
      cell: ({ row }) => (
        <Badge variant={RISK_VARIANT[row.original.riskLevel]}>
          {RISK_LABEL[row.original.riskLevel]}
        </Badge>
      ),
    },
    {
      id: "motivos",
      header: "Motivos",
      accessorFn: (o) => o.reasons.join(", "),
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

  const riskTab =
    risky.length === 0 ? (
      <EmptyState
        title="Nenhuma oportunidade em risco"
        description="Todas as oportunidades abertas têm próxima ação definida e nenhum risco explícito registrado."
      />
    ) : (
      <div className="flex flex-col gap-3">
        {actionError ? <p className="font-sans text-[12px] text-danger">{actionError}</p> : null}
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
        {riskyFilteredBody}
      </div>
    );

  const qualityTab = (
    <div className="flex flex-col gap-3">
      <IssueGroup
        title="Oportunidades abertas sem próxima ação"
        count={quality.opportunitiesWithoutNextAction.length}
      >
        <ul className="flex flex-col gap-1">
          {quality.opportunitiesWithoutNextAction.map((opportunity) => (
            <li key={opportunity.id}>
              <button
                type="button"
                className="font-sans text-xs text-accent hover:underline"
                onClick={() =>
                  void navigate({
                    to: "/app/opportunities/$opportunityId",
                    params: { opportunityId: opportunity.id },
                  })
                }
              >
                {opportunity.name}
              </button>
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup title="Empresas sem grupo econômico" count={quality.companiesWithoutGroup.length}>
        <ul className="flex flex-col gap-1">
          {quality.companiesWithoutGroup.map((company) => (
            <li key={company.id}>
              <button
                type="button"
                className="font-sans text-xs text-accent hover:underline"
                onClick={() =>
                  void navigate({
                    to: "/app/companies/$companyId",
                    params: { companyId: company.id },
                  })
                }
              >
                {company.name}
              </button>
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup
        title="Contatos sem telefone cadastrado"
        count={quality.peopleWithoutPhone.length}
      >
        <ul className="flex flex-col gap-1">
          {quality.peopleWithoutPhone.map((person) => (
            <li key={person.id} className="font-sans text-xs text-text">
              {person.name}
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup
        title="Leads com correspondência ambígua não resolvida"
        count={quality.ambiguousLeads.length}
      >
        <ul className="flex flex-col gap-1">
          {quality.ambiguousLeads.map((lead) => (
            <li key={lead.id} className="font-sans text-xs text-text">
              {lead.contactName ?? lead.channelHandle}
            </li>
          ))}
        </ul>
      </IssueGroup>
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

  const forecastColumns: ColumnDef<ForecastDto>[] = [
    {
      id: "alvo",
      header: "Alvo",
      accessorFn: (f) => `${f.targetName} (${f.targetType === "vendedor" ? "vendedor" : "equipe"})`,
    },
    {
      id: "periodo",
      header: "Período",
      accessorFn: (f) => `${formatCloseDate(f.periodStart)} – ${formatCloseDate(f.periodEnd)}`,
    },
    {
      id: "meta",
      header: "Meta",
      accessorFn: (f) => f.amount,
      meta: { align: "right" },
      cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()),
    },
    {
      id: "pipeline",
      header: "Pipeline aberto",
      accessorFn: (f) => f.openPipelineValue,
      meta: { align: "right" },
      cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()),
    },
    {
      id: "cobertura",
      header: "Cobertura",
      accessorFn: (f) => f.coverageRatio,
      meta: { align: "right" },
      cell: ({ getValue }) => {
        const v = getValue<number | null>();
        return v === null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}×`;
      },
    },
    {
      id: "forecast",
      header: "Forecast ponderado",
      accessorFn: (f) => f.weightedForecastValue,
      meta: { align: "right" },
      cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()),
    },
    {
      id: "ganho",
      header: "Ganho real",
      accessorFn: (f) => f.wonValue,
      meta: { align: "right" },
      cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()),
    },
    {
      id: "atingimento",
      header: "Atingimento",
      accessorFn: (f) => f.achievementRatio,
      meta: { align: "right" },
      cell: ({ getValue }) => formatPercent(getValue<number | null>()),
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

  const forecastTab = (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="font-sans text-xs text-text-muted">
          Cobertura de pipeline (aberto / meta), forecast ponderado por probabilidade e atingimento
          real (ganho no período / meta).
        </p>
        <CreateSalesTargetDialog
          users={users}
          teams={teams}
          onCreated={() => void reloadForecast()}
        />
      </div>
      {targetActionError ? (
        <p className="font-sans text-[12px] text-danger">{targetActionError}</p>
      ) : null}
      {forecast.length === 0 ? (
        <EmptyState
          title="Nenhuma meta cadastrada"
          description="Cadastre uma meta de vendas (vendedor ou equipe) para ver cobertura, forecast e atingimento reais."
        />
      ) : (
        <DataTable
          columns={forecastColumns}
          data={forecast}
          getRowId={(f) => f.id}
          caption="Metas e forecast"
        />
      )}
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
