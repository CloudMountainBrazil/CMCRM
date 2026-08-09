import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, Button, DataTable, DistributionPieChart, EmptyState, PipelineFunnelChart, Select, SkeletonStack, StatTile, Tabs } from "design-system";
import {
  getDataQuality,
  getPipelineOverview,
  getPipelineRisk,
  type DataQualityDto,
  type OpportunityRiskLevel,
  type PipelineOverviewDto,
  type PipelineRiskItemDto,
} from "../../api/analytics.js";
import { ApiError } from "../../api/client.js";
import { formatCurrencyBRL } from "../opportunities/format.js";
import { createTask } from "../../api/tasks.js";
import { listTeams, type TeamDto } from "../../api/users-teams.js";

const ALL_TEAMS_FILTER = "todas";

const RISK_VARIANT: Record<OpportunityRiskLevel, BadgeVariant> = { alto: "danger", atencao: "warning", baixo: "inactive" };
const RISK_LABEL: Record<OpportunityRiskLevel, string> = { alto: "Alto", atencao: "Atenção", baixo: "Baixo" };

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

function IssueGroup({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {title} ({count})
      </h4>
      {count === 0 ? <p className="font-sans text-xs text-success">Nenhum problema encontrado.</p> : children}
    </div>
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
  const [distributionDimension, setDistributionDimension] = useState<DistributionDimension>("estagio");

  useEffect(() => {
    Promise.all([getPipelineOverview(), getPipelineRisk(), getDataQuality(), listTeams()])
      .then(([overviewDto, riskyList, qualityDto, teamsList]) => {
        setOverview(overviewDto);
        setRisky(riskyList);
        setQuality(qualityDto);
        setTeams(teamsList);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Não foi possível carregar os relatórios."))
      .finally(() => setLoading(false));
  }, []);

  // Refiltra no backend (`teamId` real, resolvido via `owner_user_id -> users.team_id` em
  // `AnalyticsService`) sempre que o filtro de equipe muda — nunca um filtro em memória sem
  // o dado de equipe do dono (o DTO de risco não carrega `teamId`, só `ownerUserId`/`ownerName`).
  useEffect(() => {
    if (loading) return;
    setRiskyLoading(true);
    getPipelineRisk(teamFilter === ALL_TEAMS_FILTER ? undefined : teamFilter)
      .then(setRisky)
      .catch((err) => setActionError(err instanceof ApiError ? err.message : "Não foi possível filtrar por equipe."))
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
        <p className="font-sans text-xs text-danger">{error ?? "Não foi possível carregar os relatórios."}</p>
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

  const distributionSlicesByDimension: Record<DistributionDimension, PipelineOverviewDto["distributionByStage"]> = {
    estagio: overview.distributionByStage,
    origem: overview.distributionByOrigin,
    equipe: overview.distributionByTeam,
    vendedor: overview.distributionBySeller,
  };
  const hasAnyDistribution = DISTRIBUTION_DIMENSIONS.some((d) => distributionSlicesByDimension[d.value].length > 0);

  const overviewTab = (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Pipeline aberto" value={formatCurrencyBRL(overview.openPipelineValue)} />
        <StatTile label="Ganho (etapa Ganha)" value={formatCurrencyBRL(overview.wonValue)} />
        <StatTile label="Oportunidades em risco" value={String(overview.riskyOpportunitiesCount)} />
        <StatTile label="Tarefas atrasadas" value={String(overview.overdueTasksCount)} />
      </div>
      <p className="font-sans text-xs text-text-muted">
        {overview.openOpportunitiesCount} oportunidades abertas em {overview.companiesCount} empresas cadastradas.
      </p>
      {overview.funnel.length > 0 ? (
        <div className="rounded-ds border border-border bg-surface px-4 py-4">
          <h3 className="mb-3 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Funil de conversão</h3>
          <PipelineFunnelChart stages={overview.funnel} />
        </div>
      ) : null}
      {hasAnyDistribution ? (
        <div className="rounded-ds border border-border bg-surface px-4 py-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Distribuição do pipeline aberto</h3>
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
            <p className="font-sans text-xs text-text-muted">Sem oportunidades abertas com dado suficiente nesta dimensão.</p>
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
          onClick={() => void navigate({ to: "/app/opportunities/$opportunityId", params: { opportunityId: row.original.id } })}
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
      cell: ({ row }) => <Badge variant={RISK_VARIANT[row.original.riskLevel]}>{RISK_LABEL[row.original.riskLevel]}</Badge>,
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
          <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={() => void handleCreateTaskForOwner(row.original)}>
            Criar ação ao vendedor
          </Button>
        ),
    },
  ];

  const riskTab =
    risky.length === 0 ? (
      <EmptyState title="Nenhuma oportunidade em risco" description="Todas as oportunidades abertas têm próxima ação definida e nenhum risco explícito registrado." />
    ) : (
      <div className="flex flex-col gap-3">
        {actionError ? <p className="font-sans text-[12px] text-danger">{actionError}</p> : null}
        <Select
          aria-label="Filtrar por equipe"
          value={teamFilter}
          onValueChange={setTeamFilter}
          options={[{ value: ALL_TEAMS_FILTER, label: "Equipe: todas" }, ...teams.map((team) => ({ value: team.id, label: team.name }))]}
          className="w-48"
        />
        {riskyLoading ? (
          <SkeletonStack widths={["60%", "40%"]} />
        ) : riskyFiltered.length === 0 ? (
          <EmptyState title="Nenhuma oportunidade em risco nesta equipe" description="Ajuste o filtro de equipe para ver outras oportunidades." />
        ) : (
          <DataTable columns={riskColumns} data={riskyFiltered} getRowId={(o) => o.id} caption="Pipeline em risco" />
        )}
      </div>
    );

  const qualityTab = (
    <div className="flex flex-col gap-3">
      <IssueGroup title="Oportunidades abertas sem próxima ação" count={quality.opportunitiesWithoutNextAction.length}>
        <ul className="flex flex-col gap-1">
          {quality.opportunitiesWithoutNextAction.map((opportunity) => (
            <li key={opportunity.id}>
              <button
                type="button"
                className="font-sans text-xs text-accent hover:underline"
                onClick={() => void navigate({ to: "/app/opportunities/$opportunityId", params: { opportunityId: opportunity.id } })}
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
                onClick={() => void navigate({ to: "/app/companies/$companyId", params: { companyId: company.id } })}
              >
                {company.name}
              </button>
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup title="Contatos sem telefone cadastrado" count={quality.peopleWithoutPhone.length}>
        <ul className="flex flex-col gap-1">
          {quality.peopleWithoutPhone.map((person) => (
            <li key={person.id} className="font-sans text-xs text-text">
              {person.name}
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup title="Leads com correspondência ambígua não resolvida" count={quality.ambiguousLeads.length}>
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

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Relatórios</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">Visão consolidada de pipeline e qualidade de dados, calculada ao vivo a partir dos registros reais.</p>
      </div>
      <Tabs
        ariaLabel="Seções de Relatórios"
        items={[
          { value: "visao-geral", label: "Visão geral", content: overviewTab },
          { value: "pipeline-risco", label: "Pipeline em risco", content: riskTab },
          { value: "qualidade-dados", label: "Qualidade dos dados", content: qualityTab },
        ]}
      />
    </div>
  );
}
