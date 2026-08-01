import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, Button, DataTable, EmptyState, Select, SkeletonStack, StatTile, Tabs } from "design-system";
import type { Company, Opportunity, Person, Task } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { companyRoute, formatCurrencyBRL, opportunityRoute } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const ALL_TEAMS_FILTER = "todas";

type OpportunityRiskLevel = "alto" | "atencao" | "baixo";

/** Mesma data de referência de `TodayPage.TODAY_START`/`TasksPage.REFERENCE_NOW` (início do dia 28/07/2026). */
const REFERENCE_NOW = new Date("2026-07-28T00:00:00.000Z");

function IssueGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {title} ({count})
      </h4>
      {count === 0 ? <p className="font-sans text-xs text-success">Nenhum problema encontrado.</p> : children}
    </div>
  );
}

const RISK_VARIANT: Record<OpportunityRiskLevel, BadgeVariant> = { alto: "danger", atencao: "warning", baixo: "inactive" };
const RISK_LABEL: Record<OpportunityRiskLevel, string> = { alto: "Alto", atencao: "Atenção", baixo: "Baixo" };

/*
 * Ausência de stakeholders mapeados NÃO entra aqui como sinal de risco:
 * 8 das 10 oportunidades abertas têm `stakeholders: []` (lacuna de
 * modelagem já registrada como item de qualidade de dados, não risco de
 * negócio) — incluí-la aqui inflaria "Pipeline em risco" para quase todo o
 * pipeline aberto, diluindo o sinal real. Só `risks` (explícito, doc 05
 * §6.5/§6.6) e ausência de próxima ação contam como risco de fato.
 */
function opportunityRiskLevel(opportunity: Opportunity): OpportunityRiskLevel {
  const riskCount = opportunity.risks?.length ?? 0;
  const noNextAction = !opportunity.nextAction;
  if (riskCount >= 2 || (riskCount >= 1 && noNextAction)) return "alto";
  if (riskCount >= 1 || noNextAction) return "atencao";
  return "baixo";
}

function riskReasons(opportunity: Opportunity): string[] {
  const reasons = [...(opportunity.risks ?? [])];
  if (!opportunity.nextAction) reasons.push("Sem próxima ação definida");
  return reasons;
}

/**
 * Relatórios (Fase 13, doc 05 §5, doc 08 item 68). Diferente das outras
 * rotas desta fase, esta cobre 2 itens de navegação do App Shell sem rota
 * própria no doc 05 (`design/app-shell-meu-dia-v1.html`, grupo
 * "Inteligência": "Pipeline em risco" e "Qualidade dos dados") — decisão 17
 * do doc 08 já previa tratá-los como sub-views desta página quando a Fase
 * 13 a implementasse de fato. As 3 abas usam só dado real, calculado ao
 * vivo (mesma disciplina do item 63): nenhum KPI é hardcoded. Fase 14 (doc
 * 08 item 74) completou o Roteiro D (doc 05 §10) na aba "Pipeline em
 * risco": filtro de equipe (`teams`, estendido em `useCompaniesData`) e
 * ação "Criar ação ao vendedor" por linha, mesmo padrão de tarefa local já
 * usado em `CompaniesPage.handleCreateTask`/`TasksPage` (botão de ação
 * compacto em célula de tabela).
 */
export function ReportsPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [teamFilter, setTeamFilter] = useState(ALL_TEAMS_FILTER);
  const [extraTasks, setExtraTasks] = useState<Task[]>([]);

  if (data.loading) {
    return (
      <div className="mx-auto flex max-w-[1200px] flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  const openOpportunities = data.opportunities.filter((opportunity) => opportunity.status === "aberta");
  const openPipelineValue = openOpportunities.reduce((total, opportunity) => total + opportunity.value, 0);
  const wonValue = data.opportunities.filter((opportunity) => opportunity.stageId === "ganhas").reduce((total, opportunity) => total + opportunity.value, 0);
  const overdueTasks = data.tasks.filter((task) => task.status !== "concluida" && task.status !== "cancelada" && new Date(task.dueAt) < REFERENCE_NOW);
  const riskyOpportunities = openOpportunities.filter((opportunity) => opportunityRiskLevel(opportunity) !== "baixo");
  const teamOptions = data.teams.filter((team) => riskyOpportunities.some((opportunity) => opportunity.teamId === team.id));
  const riskyOpportunitiesFiltered = riskyOpportunities.filter((opportunity) => teamFilter === ALL_TEAMS_FILTER || opportunity.teamId === teamFilter);

  function handleCreateTaskForOwner(opportunity: Opportunity) {
    const owner = data.users.find((user) => user.id === opportunity.ownerUserId);
    const newTask: Task = {
      id: `task-local-${opportunity.id}-${extraTasks.length}`,
      title: `Tarefa — ${opportunity.name}`,
      assigneeUserId: opportunity.ownerUserId,
      priority: "media",
      dueAt: REFERENCE_NOW.toISOString(),
      status: "aberta",
      relatedCompanyId: opportunity.companyId,
      relatedOpportunityId: opportunity.id,
      origin: "manual",
      createdByUserId: data.currentUserId ?? "user-alvaro",
    };
    setExtraTasks((current) => [...current, newTask]);
    showToast(`Tarefa criada para ${owner?.name ?? "o vendedor"} sobre ${opportunity.name}.`);
  }

  const companiesWithoutGroup = data.companies.filter((company) => !company.economicGroupId);
  const opportunitiesWithoutStakeholders = openOpportunities.filter((opportunity) => opportunity.stakeholders.length === 0);
  const opportunitiesWithoutNextAction = openOpportunities.filter((opportunity) => !opportunity.nextAction);
  const peopleWithoutPhone = data.people.filter((person) => !person.phones || person.phones.length === 0);
  const ambiguousLeads = data.leads.filter((lead) => (lead.ambiguousMatches?.length ?? 0) > 0);

  const overviewTab = (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Pipeline aberto" value={formatCurrencyBRL(openPipelineValue)} />
        <StatTile label="Ganho (etapa Ganhas)" value={formatCurrencyBRL(wonValue)} />
        <StatTile label="Oportunidades em risco" value={String(riskyOpportunities.length)} />
        <StatTile label="Tarefas atrasadas" value={String(overdueTasks.length)} />
      </div>
      <p className="font-sans text-xs text-text-muted">
        {openOpportunities.length} oportunidades abertas em {data.companies.length} empresas cadastradas.
      </p>
    </div>
  );

  const riskColumns: ColumnDef<Opportunity>[] = [
    {
      id: "nome",
      header: "Oportunidade",
      accessorFn: (opportunity) => opportunity.name,
      cell: ({ row }) => (
        <button type="button" className="text-left font-semibold text-text hover:text-accent" onClick={() => navigate({ to: opportunityRoute(row.original.id) })}>
          {row.original.name}
        </button>
      ),
    },
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (opportunity) => data.companies.find((company) => company.id === opportunity.companyId)?.name ?? "—",
    },
    { id: "valor", header: "Valor", accessorFn: (opportunity) => opportunity.value, meta: { align: "right" }, cell: ({ getValue }) => formatCurrencyBRL(getValue<number>()) },
    {
      id: "vendedor",
      header: "Vendedor",
      accessorFn: (opportunity) => data.users.find((user) => user.id === opportunity.ownerUserId)?.name ?? "—",
    },
    {
      id: "risco",
      header: "Risco",
      accessorFn: (opportunity) => opportunityRiskLevel(opportunity),
      cell: ({ row }) => {
        const level = opportunityRiskLevel(row.original);
        return <Badge variant={RISK_VARIANT[level]}>{RISK_LABEL[level]}</Badge>;
      },
    },
    {
      id: "motivos",
      header: "Motivos",
      accessorFn: (opportunity) => riskReasons(opportunity).join(", "),
      cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
    },
    {
      id: "acoes",
      header: "",
      accessorFn: () => "",
      cell: ({ row }) => (
        <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={() => handleCreateTaskForOwner(row.original)}>
          Criar ação ao vendedor
        </Button>
      ),
    },
  ];

  const riskTab =
    riskyOpportunities.length === 0 ? (
      <EmptyState title="Nenhuma oportunidade em risco" description="Todas as oportunidades abertas têm próxima ação e stakeholders mapeados." />
    ) : (
      <div className="flex flex-col gap-3">
        <Select
          aria-label="Filtrar por equipe"
          value={teamFilter}
          onValueChange={setTeamFilter}
          options={[{ value: ALL_TEAMS_FILTER, label: "Equipe: todas" }, ...teamOptions.map((team) => ({ value: team.id, label: team.name }))]}
          className="w-48"
        />
        {riskyOpportunitiesFiltered.length === 0 ? (
          <EmptyState title="Nenhuma oportunidade em risco nesta equipe" description="Ajuste o filtro de equipe para ver outras oportunidades." />
        ) : (
          <DataTable columns={riskColumns} data={riskyOpportunitiesFiltered} getRowId={(opportunity) => opportunity.id} caption="Pipeline em risco" />
        )}
      </div>
    );

  const qualityTab = (
    <div className="flex flex-col gap-3">
      <IssueGroup title="Empresas sem grupo econômico" count={companiesWithoutGroup.length}>
        <ul className="flex flex-col gap-1">
          {companiesWithoutGroup.map((company: Company) => (
            <li key={company.id}>
              <button type="button" className="font-sans text-xs text-accent hover:underline" onClick={() => navigate({ to: companyRoute(company.id) })}>
                {company.name}
              </button>
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup title="Oportunidades abertas sem stakeholder mapeado" count={opportunitiesWithoutStakeholders.length}>
        <ul className="flex flex-col gap-1">
          {opportunitiesWithoutStakeholders.map((opportunity) => (
            <li key={opportunity.id}>
              <button type="button" className="font-sans text-xs text-accent hover:underline" onClick={() => navigate({ to: opportunityRoute(opportunity.id) })}>
                {opportunity.name}
              </button>
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup title="Oportunidades abertas sem próxima ação" count={opportunitiesWithoutNextAction.length}>
        <ul className="flex flex-col gap-1">
          {opportunitiesWithoutNextAction.map((opportunity) => (
            <li key={opportunity.id}>
              <button type="button" className="font-sans text-xs text-accent hover:underline" onClick={() => navigate({ to: opportunityRoute(opportunity.id) })}>
                {opportunity.name}
              </button>
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup title="Contatos sem telefone cadastrado" count={peopleWithoutPhone.length}>
        <ul className="flex flex-col gap-1">
          {peopleWithoutPhone.map((person: Person) => (
            <li key={person.id} className="font-sans text-xs text-text">
              {person.name}
            </li>
          ))}
        </ul>
      </IssueGroup>
      <IssueGroup title="Leads com correspondência ambígua não resolvida" count={ambiguousLeads.length}>
        <ul className="flex flex-col gap-1">
          {ambiguousLeads.map((lead) => (
            <li key={lead.id} className="font-sans text-xs text-text">
              {lead.contactName ?? lead.channelHandle}
            </li>
          ))}
        </ul>
      </IssueGroup>
    </div>
  );

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Relatórios</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">Visão consolidada de pipeline e qualidade de dados, calculada a partir dos registros reais.</p>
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
