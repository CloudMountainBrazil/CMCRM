import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, Button, DataTable, EmptyState, FilterBar, Select, SkeletonStack } from "design-system";
import { getActiveScenarioId, type Company, type Task } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { companyRoute, formatCurrencyBRL, opportunityRoute } from "../today/format";
import { CompanySidePanel } from "./CompanySidePanel";
import {
  COMPANIES_REFERENCE_NOW,
  RISK_BADGE_VARIANT,
  RISK_LABEL,
  companyRiskLevel,
  companyStatusBadge,
  formatLastInteraction,
  openOpportunitiesFor,
  pipelineValueFor,
  segmentLabel,
} from "./format";
import { useCompaniesData } from "./useCompaniesData";

function readQueryFromUrl(): string {
  return new URLSearchParams(window.location.search).get("q") ?? "";
}

function readImportingFlag(): boolean {
  return new URLSearchParams(window.location.search).get("companiesImporting") === "1";
}

function readErrorFlag(): boolean {
  return new URLSearchParams(window.location.search).get("companiesError") === "1";
}

const ALL_FILTER = "todos";

interface CompanyRow {
  company: Company;
  ownerName: string;
  groupName: string;
  openOppCount: number;
  pipelineValue: number;
}

export function CompaniesPage() {
  const data = useCompaniesData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState(readQueryFromUrl);
  const [segmentFilter, setSegmentFilter] = useState(ALL_FILTER);
  const [ownerFilter, setOwnerFilter] = useState(ALL_FILTER);
  const [sidePanelCompanyId, setSidePanelCompanyId] = useState<string | null>(null);
  const [extraTasks, setExtraTasks] = useState<Task[]>([]);
  const [errorActive, setErrorActive] = useState(readErrorFlag);
  const [importing, setImporting] = useState(readImportingFlag);

  // Reset de estado local ao trocar de cenário — mesmo padrão de
  // `TodayPage`/`CommunicationsPage` (ajustar estado durante a renderização).
  const activeScenarioId = getActiveScenarioId();
  const [stateScenarioId, setStateScenarioId] = useState(activeScenarioId);
  if (stateScenarioId !== activeScenarioId) {
    setStateScenarioId(activeScenarioId);
    setSidePanelCompanyId(null);
    setExtraTasks([]);
    setErrorActive(readErrorFlag());
    setImporting(readImportingFlag());
  }

  /*
   * Estados "importando"/"erro" (doc 05 §13) resolvidos por query param
   * local, mesmo mecanismo de `?todayDelay=`/`?commSendFail=1` (doc 08,
   * decisões 24/32/40) — nenhum dos dois tem sinal correspondente no
   * dataset. Manipulação manual de `window.history`, não `navigate({
   * search })`, para seguir o mesmo padrão já usado por `?thread=` em
   * Comunicações (o protótipo não registra `Register` do TanStack Router —
   * decisão 18 — então a API tipada de `search` do router não está
   * disponível aqui).
   */
  function activateImporting() {
    setImporting(true);
    const url = new URL(window.location.href);
    url.searchParams.set("companiesImporting", "1");
    window.history.replaceState(window.history.state, "", url);
  }

  function dismissImporting() {
    setImporting(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("companiesImporting");
    window.history.replaceState(window.history.state, "", url);
  }

  function retryAfterError() {
    setErrorActive(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("companiesError");
    window.history.replaceState(window.history.state, "", url);
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    if (searchQuery) url.searchParams.set("q", searchQuery);
    else url.searchParams.delete("q");
    window.history.replaceState(window.history.state, "", url);
  }, [searchQuery]);

  const segmentOptions = Array.from(new Set(data.companies.map(segmentLabel))).sort();
  const ownerOptions = data.users.filter((user) => data.companies.some((company) => company.ownerUserId === user.id));

  const filteredCompanies = data.companies.filter((company) => {
    const matchesSearch = searchQuery.trim().length === 0 || company.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
    const matchesSegment = segmentFilter === ALL_FILTER || segmentLabel(company) === segmentFilter;
    const matchesOwner = ownerFilter === ALL_FILTER || company.ownerUserId === ownerFilter;
    return matchesSearch && matchesSegment && matchesOwner;
  });

  const rows: CompanyRow[] = filteredCompanies.map((company) => ({
    company,
    ownerName: data.users.find((user) => user.id === company.ownerUserId)?.name ?? "—",
    groupName: data.economicGroups.find((group) => group.id === company.economicGroupId)?.name ?? "—",
    openOppCount: openOpportunitiesFor(company.id, data.opportunities).length,
    pipelineValue: pipelineValueFor(company.id, data.opportunities),
  }));

  const filtersActive = searchQuery.trim().length > 0 || segmentFilter !== ALL_FILTER || ownerFilter !== ALL_FILTER;
  const sidePanelCompany = data.companies.find((company) => company.id === sidePanelCompanyId) ?? null;

  function clearFilters() {
    setSearchQuery("");
    setSegmentFilter(ALL_FILTER);
    setOwnerFilter(ALL_FILTER);
  }

  function handleCreateTask(company: Company) {
    const newTask: Task = {
      id: `task-local-${company.id}-${extraTasks.length}`,
      title: `Tarefa — ${company.name}`,
      assigneeUserId: data.currentUserId ?? "user-alvaro",
      priority: "media",
      dueAt: COMPANIES_REFERENCE_NOW.toISOString(),
      status: "aberta",
      relatedCompanyId: company.id,
      origin: "manual",
      createdByUserId: data.currentUserId ?? "user-alvaro",
    };
    setExtraTasks((current) => [...current, newTask]);
    showToast(`Tarefa criada para ${company.name}.`);
  }

  function handleOpen360(company: Company) {
    setSidePanelCompanyId(null);
    navigate({ to: companyRoute(company.id) });
  }

  function handleOpenOpportunity(opportunityId: string) {
    setSidePanelCompanyId(null);
    navigate({ to: opportunityRoute(opportunityId) });
  }

  const columns: ColumnDef<CompanyRow>[] = [
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (row) => row.company.name,
      cell: ({ row }) => (
        <span className="flex items-center gap-2 font-semibold text-text">
          <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-mist text-[8.5px] font-bold text-accent">
            {row.original.company.name
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join("")
              .toUpperCase()}
          </span>
          {row.original.company.name}
        </span>
      ),
    },
    { id: "segmento", header: "Segmento", accessorFn: (row) => segmentLabel(row.company) },
    { id: "grupo", header: "Grupo", accessorFn: (row) => row.groupName, cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span> },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.ownerName },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => row.company.relationshipStatus,
      cell: ({ row }) => {
        const badge = companyStatusBadge(row.original.company);
        return <Badge variant={badge.variant}>{badge.label}</Badge>;
      },
    },
    {
      id: "oportunidades",
      header: "Oport.",
      accessorFn: (row) => row.openOppCount,
      meta: { align: "right" },
    },
    {
      id: "pipeline",
      header: "Pipeline",
      accessorFn: (row) => row.pipelineValue,
      meta: { align: "right" },
      cell: ({ getValue }) => {
        const value = getValue<number>();
        return <span>{value > 0 ? formatCurrencyBRL(value) : "—"}</span>;
      },
    },
    {
      id: "ultima",
      header: "Última",
      accessorFn: (row) => row.company.lastInteractionAt ?? "",
      cell: ({ row }) => <span className="text-text-muted">{formatLastInteraction(row.original.company.lastInteractionAt)}</span>,
    },
    {
      id: "proxima",
      header: "Próxima",
      accessorFn: (row) => row.company.nextAction ?? "—",
    },
    {
      id: "risco",
      header: "Risco",
      accessorFn: (row) => companyRiskLevel(row.company, data.opportunities),
      cell: ({ getValue }) => {
        const risk = getValue<ReturnType<typeof companyRiskLevel>>();
        return <Badge variant={RISK_BADGE_VARIANT[risk]}>{RISK_LABEL[risk]}</Badge>;
      },
    },
  ];

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">Empresas</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {data.loading ? "Carregando…" : `${data.companies.length} ${data.companies.length === 1 ? "registro" : "registros"}`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={importing} onClick={activateImporting}>
            Importar
          </Button>
          <Button variant="primary" onClick={() => showToast("Criação manual de empresa fica fora do escopo deste protótipo.")}>
            + Empresa
          </Button>
        </div>
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : importing ? (
        <>
          <div className="flex items-center gap-3 rounded-ds border border-warning bg-warning-bg px-3.5 py-2.5 font-sans text-xs text-warning">
            <span>Importando carteira_clientes_julho.csv — 640 de 1.100 linhas processadas.</span>
            <div className="h-1.5 w-40 overflow-hidden rounded-full bg-mist">
              <div className="h-full w-[58%] rounded-full bg-accent" />
            </div>
            <span className="ml-auto">
              <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={dismissImporting}>
                Ver depois
              </Button>
            </span>
          </div>
          <DataTable
            columns={columns.slice(0, 4)}
            data={rows.slice(0, 2)}
            emptyMessage="Nenhum registro processado ainda."
            caption="Empresas — importação em andamento"
          />
        </>
      ) : errorActive ? (
        <div className="flex items-center gap-3 rounded-ds border border-danger bg-danger-bg px-3.5 py-2.5 font-sans text-xs text-danger">
          <span>Não foi possível carregar a lista de empresas agora. Seus dados estão seguros — tente novamente.</span>
          <span className="ml-auto">
            <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={retryAfterError}>
              Tentar novamente
            </Button>
          </span>
        </div>
      ) : data.companies.length === 0 ? (
        <EmptyState
          title="Nenhuma empresa cadastrada ainda"
          description="Importe sua carteira atual por CSV ou conecte o Google Workspace/Microsoft 365 para que o CMCRM identifique empresas a partir dos seus e-mails."
          action={
            <div className="flex gap-2">
              <Button variant="primary" onClick={activateImporting}>
                Importar CSV
              </Button>
              <Button variant="secondary" onClick={() => navigate({ to: "/app/admin/integrations/google" })}>
                Conectar e-mail
              </Button>
            </div>
          }
        />
      ) : (
        <>
          <FilterBar searchValue={searchQuery} onSearchChange={setSearchQuery} searchPlaceholder="Buscar empresa…" searchLabel="Buscar empresas">
            <Select
              aria-label="Filtrar por segmento"
              value={segmentFilter}
              onValueChange={setSegmentFilter}
              options={[{ value: ALL_FILTER, label: "Segmento: todos" }, ...segmentOptions.map((segment) => ({ value: segment, label: segment }))]}
              className="w-44"
            />
            <Select
              aria-label="Filtrar por responsável"
              value={ownerFilter}
              onValueChange={setOwnerFilter}
              options={[{ value: ALL_FILTER, label: "Responsável: todos" }, ...ownerOptions.map((user) => ({ value: user.id, label: user.name }))]}
              className="w-44"
            />
            {filtersActive ? (
              <Button variant="secondary" className="h-8 px-2.5 text-xs" onClick={clearFilters}>
                Limpar filtros
              </Button>
            ) : null}
          </FilterBar>

          {rows.length === 0 ? (
            <EmptyState
              title="Nenhum resultado para os filtros aplicados"
              description="Ajuste os filtros ou limpe-os para ver todos os registros."
              action={
                <Button variant="secondary" onClick={clearFilters}>
                  Limpar filtros
                </Button>
              }
            />
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              getRowId={(row) => row.company.id}
              onRowClick={(row) => setSidePanelCompanyId(row.company.id)}
              pageSize={20}
              caption="Empresas"
            />
          )}
        </>
      )}

      <CompanySidePanel
        company={sidePanelCompany}
        economicGroups={data.economicGroups}
        opportunities={data.opportunities}
        users={data.users}
        onOpenChange={(open) => !open && setSidePanelCompanyId(null)}
        onCreateTask={handleCreateTask}
        onOpen360={handleOpen360}
        onOpenOpportunity={handleOpenOpportunity}
      />
    </div>
  );
}
