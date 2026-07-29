import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  Input,
  KanbanBoard,
  Select,
  SkeletonStack,
  type KanbanCardData,
  type KanbanColumn,
} from "design-system";
import { getActiveScenarioId, pipeline, type Opportunity } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { formatCurrencyBRL, opportunityRoute } from "../today/format";
import { InfoPopover, InfoPopoverField } from "./InfoPopover";
import { OpportunityCardContent } from "./OpportunityCard";
import { OpportunitySidePanel } from "./OpportunitySidePanel";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  formatCloseDate,
  missingEntryRequirements,
  opportunityRiskLevel,
  outcomeBadge,
  stageById,
  stageName,
} from "./format";
import { useOpportunitiesData } from "./useOpportunitiesData";

type OpportunityView = "kanban" | "tabela";

interface OverridesState {
  stageById: Record<string, string>;
  nextActionById: Record<string, string>;
  expectedCloseDateById: Record<string, string>;
  valueById: Record<string, number>;
  conflictResolvedIds: string[];
}

function emptyOverrides(): OverridesState {
  return { stageById: {}, nextActionById: {}, expectedCloseDateById: {}, valueById: {}, conflictResolvedIds: [] };
}

function applyOverrides(opportunity: Opportunity, overrides: OverridesState): Opportunity {
  return {
    ...opportunity,
    stageId: overrides.stageById[opportunity.id] ?? opportunity.stageId,
    nextAction: overrides.nextActionById[opportunity.id] ?? opportunity.nextAction,
    expectedCloseDate: overrides.expectedCloseDateById[opportunity.id] ?? opportunity.expectedCloseDate,
    value: overrides.valueById[opportunity.id] ?? opportunity.value,
    conflict: overrides.conflictResolvedIds.includes(opportunity.id) ? undefined : opportunity.conflict,
  };
}

interface PendingValidation {
  opportunityId: string;
  targetStageId: string;
  nextAction: string;
  expectedCloseDate: string;
}

interface OpportunityKanbanCard extends KanbanCardData {
  opportunity: Opportunity;
}

function readQueryFromUrl(): string {
  return new URLSearchParams(window.location.search).get("q") ?? "";
}

function readViewFromUrl(): OpportunityView {
  return new URLSearchParams(window.location.search).get("view") === "tabela" ? "tabela" : "kanban";
}

const ALL_FILTER = "todos";

function conflictFieldLabel(field: "stageId" | "value" | "expectedCloseDate"): string {
  if (field === "value") return "Valor";
  if (field === "stageId") return "Etapa";
  return "Previsão de fechamento";
}

export function OpportunitiesPage() {
  const data = useOpportunitiesData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [view, setView] = useState<OpportunityView>(readViewFromUrl);
  const [searchQuery, setSearchQuery] = useState(readQueryFromUrl);
  const [teamFilter, setTeamFilter] = useState(ALL_FILTER);
  const [ownerFilter, setOwnerFilter] = useState(ALL_FILTER);
  const [sidePanelOpportunityId, setSidePanelOpportunityId] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<OverridesState>(emptyOverrides);
  const [pendingValidation, setPendingValidation] = useState<PendingValidation | null>(null);

  // Reset de estado local ao trocar de cenário — mesmo padrão de
  // `CompaniesPage`/`CommunicationsPage`.
  const activeScenarioId = getActiveScenarioId();
  const [stateScenarioId, setStateScenarioId] = useState(activeScenarioId);
  if (stateScenarioId !== activeScenarioId) {
    setStateScenarioId(activeScenarioId);
    setSidePanelOpportunityId(null);
    setOverrides(emptyOverrides());
    setPendingValidation(null);
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    if (searchQuery) url.searchParams.set("q", searchQuery);
    else url.searchParams.delete("q");
    window.history.replaceState(window.history.state, "", url);
  }, [searchQuery]);

  function setViewAndUrl(nextView: OpportunityView) {
    setView(nextView);
    const url = new URL(window.location.href);
    url.searchParams.set("view", nextView);
    window.history.replaceState(window.history.state, "", url);
  }

  function updateOverrides(patch: Partial<OverridesState>) {
    setOverrides((current) => ({ ...current, ...patch }));
  }

  const opportunities = data.opportunities.map((opportunity) => applyOverrides(opportunity, overrides));
  const companyName = (companyId: string) => data.companies.find((company) => company.id === companyId)?.name ?? "—";
  const ownerOf = (opportunity: Opportunity) => data.users.find((user) => user.id === opportunity.ownerUserId);
  const teamOf = (opportunity: Opportunity) => data.teams.find((team) => team.id === opportunity.teamId);

  const teamOptions = data.teams.filter((team) => opportunities.some((opportunity) => opportunity.teamId === team.id));
  const ownerOptions = data.users.filter((user) => opportunities.some((opportunity) => opportunity.ownerUserId === user.id));

  const filteredOpportunities = opportunities.filter((opportunity) => {
    const query = searchQuery.trim().toLowerCase();
    const matchesSearch =
      query.length === 0 ||
      opportunity.name.toLowerCase().includes(query) ||
      companyName(opportunity.companyId).toLowerCase().includes(query);
    const matchesTeam = teamFilter === ALL_FILTER || opportunity.teamId === teamFilter;
    const matchesOwner = ownerFilter === ALL_FILTER || opportunity.ownerUserId === ownerFilter;
    return matchesSearch && matchesTeam && matchesOwner;
  });

  const filtersActive = searchQuery.trim().length > 0 || teamFilter !== ALL_FILTER || ownerFilter !== ALL_FILTER;

  function clearFilters() {
    setSearchQuery("");
    setTeamFilter(ALL_FILTER);
    setOwnerFilter(ALL_FILTER);
  }

  /*
   * Conflito de edição (doc 05 §13, doc 08 decisão 14 do motor de cenários)
   * — reaproveita `opp-expansao-datacenter` + `?scenario=conflito-edicao`,
   * não uma interação separada da lista de 8 do doc 05 §9.5. Enquanto ativo
   * e não resolvido, substitui a área de conteúdo principal (mesmo padrão
   * do wireframe `data-view="conflito"`).
   */
  const conflictedOpportunity = opportunities.find(
    (opportunity) => opportunity.conflict && !overrides.conflictResolvedIds.includes(opportunity.id),
  );

  function resolveConflict(opportunity: Opportunity, keepLocal: boolean) {
    if (!opportunity.conflict) return;
    if (!keepLocal && opportunity.conflict.field === "value") {
      const remoteNumber = Number(opportunity.conflict.remoteValue.replace(/[^\d]/g, ""));
      updateOverrides({
        valueById: { ...overrides.valueById, [opportunity.id]: remoteNumber },
        conflictResolvedIds: [...overrides.conflictResolvedIds, opportunity.id],
      });
    } else {
      updateOverrides({ conflictResolvedIds: [...overrides.conflictResolvedIds, opportunity.id] });
    }
    const conflictUser = data.users.find((user) => user.id === opportunity.conflict?.conflictingUserId);
    showToast(keepLocal ? "Sua versão foi mantida." : `Alterações de ${conflictUser?.name ?? "outro usuário"} aplicadas.`);
  }

  function handleCardMove(opportunityId: string, toStageId: string) {
    const opportunity = opportunities.find((candidate) => candidate.id === opportunityId);
    if (!opportunity || opportunity.stageId === toStageId) return;
    const missing = missingEntryRequirements(opportunity, toStageId);
    if (missing.length > 0) {
      setPendingValidation({
        opportunityId,
        targetStageId: toStageId,
        nextAction: opportunity.nextAction ?? "",
        expectedCloseDate: opportunity.expectedCloseDate ?? "",
      });
      return;
    }
    moveCard(opportunityId, toStageId);
  }

  function moveCard(opportunityId: string, toStageId: string, extra?: { nextAction?: string; expectedCloseDate?: string }) {
    const targetStage = stageById(toStageId);
    updateOverrides({
      stageById: { ...overrides.stageById, [opportunityId]: toStageId },
      ...(extra?.nextAction !== undefined ? { nextActionById: { ...overrides.nextActionById, [opportunityId]: extra.nextAction } } : {}),
      ...(extra?.expectedCloseDate !== undefined
        ? { expectedCloseDateById: { ...overrides.expectedCloseDateById, [opportunityId]: extra.expectedCloseDate } }
        : {}),
    });
    showToast(`Movido para ${targetStage?.name ?? "nova etapa"}.`);
  }

  function submitValidation() {
    if (!pendingValidation) return;
    if (!pendingValidation.nextAction.trim() || !pendingValidation.expectedCloseDate.trim()) return;
    moveCard(pendingValidation.opportunityId, pendingValidation.targetStageId, {
      nextAction: pendingValidation.nextAction.trim(),
      expectedCloseDate: pendingValidation.expectedCloseDate.trim(),
    });
    setPendingValidation(null);
  }

  function handleEditNextAction(opportunityId: string, nextAction: string) {
    updateOverrides({ nextActionById: { ...overrides.nextActionById, [opportunityId]: nextAction } });
    showToast("Próxima ação atualizada.");
  }

  function handleOpen360(opportunityId: string) {
    setSidePanelOpportunityId(null);
    navigate({ to: opportunityRoute(opportunityId) });
  }

  const sidePanelOpportunity = opportunities.find((opportunity) => opportunity.id === sidePanelOpportunityId) ?? null;

  const kanbanColumns: KanbanColumn[] = pipeline.stages.map((stage) => {
    const cardsInStage = filteredOpportunities.filter((opportunity) => opportunity.stageId === stage.id);
    const totalValue = cardsInStage.reduce((sum, opportunity) => sum + opportunity.value, 0);
    return {
      id: stage.id,
      title: stage.name,
      tone: stage.tone === "success" ? "success" : stage.tone === "danger" ? "danger" : "default",
      meta: `${formatCurrencyBRL(totalValue)} · ${cardsInStage.length}`,
    };
  });

  const kanbanCards: OpportunityKanbanCard[] = filteredOpportunities.map((opportunity) => ({
    id: opportunity.id,
    columnId: opportunity.stageId,
    opportunity,
  }));

  interface OpportunityRow {
    opportunity: Opportunity;
    company: string;
    ownerName: string;
  }

  const rows: OpportunityRow[] = filteredOpportunities.map((opportunity) => ({
    opportunity,
    company: companyName(opportunity.companyId),
    ownerName: ownerOf(opportunity)?.name ?? "—",
  }));

  const columns: ColumnDef<OpportunityRow>[] = [
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (row) => row.opportunity.name,
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="font-semibold text-text">{row.original.opportunity.name}</span>
          <span className="text-[11px] text-text-muted">{row.original.company}</span>
        </span>
      ),
    },
    {
      id: "etapa",
      header: "Etapa",
      accessorFn: (row) => stageName(row.opportunity.stageId),
      cell: ({ row }) => {
        const badge = outcomeBadge(row.original.opportunity);
        return badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : <span>{stageName(row.original.opportunity.stageId)}</span>;
      },
    },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.ownerName },
    {
      id: "valor",
      header: "Valor",
      accessorFn: (row) => row.opportunity.value,
      meta: { align: "right" },
      cell: ({ getValue }) => <span>{formatCurrencyBRL(getValue<number>())}</span>,
    },
    {
      id: "fechamento",
      header: "Fechamento",
      accessorFn: (row) => row.opportunity.expectedCloseDate ?? "",
      cell: ({ row }) => <span className="text-text-muted">{formatCloseDate(row.original.opportunity.expectedCloseDate)}</span>,
    },
    {
      id: "proxima",
      header: "Próxima ação",
      accessorFn: (row) => row.opportunity.nextAction ?? row.opportunity.outcomeReason ?? "—",
    },
    {
      id: "risco",
      header: "Risco",
      accessorFn: (row) => opportunityRiskLevel(row.opportunity, stageById(row.opportunity.stageId)),
      cell: ({ row }) => {
        const risk = opportunityRiskLevel(row.original.opportunity, stageById(row.original.opportunity.stageId));
        const badge = <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[risk]}>{OPPORTUNITY_RISK_LABEL[risk]}</Badge>;
        if (risk === "none") return badge;
        return (
          <InfoPopover trigger={<button type="button" onClick={(event) => event.stopPropagation()}>{badge}</button>} triggerLabel={`Ver risco de ${row.original.opportunity.name}`}>
            <InfoPopoverField
              label="Risco"
              text={(row.original.opportunity.risks ?? []).join(" · ") || "Nenhum risco detalhado registrado."}
            />
          </InfoPopover>
        );
      },
    },
  ];

  return (
    <div className="flex w-full flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold text-text">Oportunidades</h1>
          <div className="inline-flex overflow-hidden rounded-ds border border-border" role="group" aria-label="Alternar entre tabela e Kanban">
            <button
              type="button"
              aria-pressed={view === "tabela"}
              onClick={() => setViewAndUrl("tabela")}
              className={`h-7 px-3 font-sans text-xs font-medium ${view === "tabela" ? "bg-accent text-accent-contrast" : "bg-surface text-text-soft hover:bg-neutral-100"}`}
            >
              Tabela
            </button>
            <button
              type="button"
              aria-pressed={view === "kanban"}
              onClick={() => setViewAndUrl("kanban")}
              className={`h-7 px-3 font-sans text-xs font-medium ${view === "kanban" ? "bg-accent text-accent-contrast" : "bg-surface text-text-soft hover:bg-neutral-100"}`}
            >
              Kanban
            </button>
          </div>
        </div>
        <Button variant="primary" onClick={() => showToast("Criação manual de oportunidade fica fora do escopo deste protótipo.")}>
          + Oportunidade
        </Button>
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : conflictedOpportunity ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-ds border border-danger bg-danger-bg px-3.5 py-2.5 font-sans text-xs text-danger">
            <span aria-hidden="true">⚠</span>
            <span>
              Esta oportunidade ("{conflictedOpportunity.name}") foi alterada por{" "}
              {data.users.find((user) => user.id === conflictedOpportunity.conflict?.conflictingUserId)?.name ?? "outro usuário"} enquanto
              você editava. Revise as mudanças antes de continuar.
            </span>
          </div>
          <div className="flex max-w-[460px] flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
            <h4 className="font-sans text-xs font-semibold text-text">Alterações concorrentes</h4>
            {conflictedOpportunity.conflict ? (
              <div className="flex items-center justify-between font-sans text-xs">
                <span className="text-text-muted">{conflictFieldLabel(conflictedOpportunity.conflict.field)}</span>
                <span className="text-text">
                  {conflictedOpportunity.conflict.localValue} → {conflictedOpportunity.conflict.remoteValue}
                </span>
              </div>
            ) : null}
            <div className="mt-1 flex gap-2">
              <Button variant="secondary" onClick={() => resolveConflict(conflictedOpportunity, true)}>
                Manter minha versão
              </Button>
              <Button variant="primary" onClick={() => resolveConflict(conflictedOpportunity, false)}>
                Descartar minha edição
              </Button>
            </div>
          </div>
        </div>
      ) : pendingValidation ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-ds border border-warning bg-warning-bg px-3.5 py-2.5 font-sans text-xs text-warning">
            <span aria-hidden="true">⚠</span>
            <span>
              A oportunidade "{opportunities.find((o) => o.id === pendingValidation.opportunityId)?.name}" não pôde avançar para{" "}
              {stageById(pendingValidation.targetStageId)?.name} — faltam dados obrigatórios. Corrija abaixo para continuar.
            </span>
          </div>
          <div className="flex max-w-[420px] flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3">
            <h4 className="font-sans text-xs font-semibold text-text">Dados obrigatórios para {stageById(pendingValidation.targetStageId)?.name}</h4>
            <label className="flex flex-col gap-1.5 font-sans text-xs">
              <span className="font-medium text-text-soft">Próxima ação</span>
              <Input
                value={pendingValidation.nextAction}
                onChange={(event) => setPendingValidation({ ...pendingValidation, nextAction: event.target.value })}
                placeholder="Descreva a próxima ação"
                error={pendingValidation.nextAction.trim().length === 0}
              />
              {pendingValidation.nextAction.trim().length === 0 ? <span className="text-danger">Campo obrigatório</span> : null}
            </label>
            <label className="flex flex-col gap-1.5 font-sans text-xs">
              <span className="font-medium text-text-soft">Previsão de fechamento</span>
              <Input
                type="date"
                value={pendingValidation.expectedCloseDate}
                onChange={(event) => setPendingValidation({ ...pendingValidation, expectedCloseDate: event.target.value })}
              />
            </label>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPendingValidation(null)}>
                Cancelar
              </Button>
              <Button variant="primary" onClick={submitValidation}>
                Salvar e avançar
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <FilterBar searchValue={searchQuery} onSearchChange={setSearchQuery} searchPlaceholder="Buscar oportunidade ou empresa…" searchLabel="Buscar oportunidades">
            <Select
              aria-label="Filtrar por equipe"
              value={teamFilter}
              onValueChange={setTeamFilter}
              options={[{ value: ALL_FILTER, label: "Equipe: todas" }, ...teamOptions.map((team) => ({ value: team.id, label: team.name }))]}
              className="w-48"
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

          {opportunities.length === 0 ? (
            <EmptyState title="Nenhuma oportunidade cadastrada ainda" description="Oportunidades aparecem aqui assim que forem criadas ou convertidas a partir de um lead." />
          ) : filteredOpportunities.length === 0 ? (
            <EmptyState
              title="Nenhum resultado para os filtros aplicados"
              description="Ajuste os filtros ou limpe-os para ver todos os registros."
              action={
                <Button variant="secondary" onClick={clearFilters}>
                  Limpar filtros
                </Button>
              }
            />
          ) : view === "kanban" ? (
            <KanbanBoard
              columns={kanbanColumns.map((column) => ({
                ...column,
                title: (
                  <span className="flex items-center gap-1">
                    <span>{column.title}</span>
                    <InfoPopover
                      trigger={
                        <button type="button" className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-mist text-[9px] font-bold text-accent">
                          i
                        </button>
                      }
                      triggerLabel={`Definição da etapa ${column.title}`}
                    >
                      {(() => {
                        const stage = stageById(column.id);
                        if (!stage) return null;
                        if (stage.type !== "aberta") {
                          return <InfoPopoverField label="Fase final" text={stage.exitTrigger} />;
                        }
                        return (
                          <>
                            <InfoPopoverField label="O que acontece" text={stage.description} />
                            <InfoPopoverField label="Gatilho de saída" text={stage.exitTrigger} />
                          </>
                        );
                      })()}
                    </InfoPopover>
                  </span>
                ),
              }))}
              cards={kanbanCards}
              minColumnWidth={140}
              onCardMove={handleCardMove}
              cardAriaLabel={(card) => `${card.opportunity.name}, ${companyName(card.opportunity.companyId)}, ${formatCurrencyBRL(card.opportunity.value)}`}
              renderCard={(card) => (
                <div onClick={() => setSidePanelOpportunityId(card.opportunity.id)} className="cursor-pointer">
                  <OpportunityCardContent
                    opportunity={card.opportunity}
                    companyName={companyName(card.opportunity.companyId)}
                    owner={ownerOf(card.opportunity)}
                    team={teamOf(card.opportunity)}
                    riskLevel={opportunityRiskLevel(card.opportunity, stageById(card.opportunity.stageId))}
                  />
                </div>
              )}
            />
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              getRowId={(row) => row.opportunity.id}
              onRowClick={(row) => setSidePanelOpportunityId(row.opportunity.id)}
              pageSize={20}
              caption="Oportunidades"
            />
          )}
        </>
      )}

      <OpportunitySidePanel
        opportunity={sidePanelOpportunity}
        companyName={sidePanelOpportunity ? companyName(sidePanelOpportunity.companyId) : ""}
        stage={sidePanelOpportunity ? stageById(sidePanelOpportunity.stageId) : undefined}
        owner={sidePanelOpportunity ? ownerOf(sidePanelOpportunity) : undefined}
        team={sidePanelOpportunity ? teamOf(sidePanelOpportunity) : undefined}
        riskLevel={sidePanelOpportunity ? opportunityRiskLevel(sidePanelOpportunity, stageById(sidePanelOpportunity.stageId)) : "none"}
        onOpenChange={(open) => !open && setSidePanelOpportunityId(null)}
        onEditNextAction={handleEditNextAction}
        onOpen360={handleOpen360}
      />
    </div>
  );
}
