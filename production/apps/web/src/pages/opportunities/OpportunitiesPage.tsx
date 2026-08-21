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
  KpiCard,
  KpiRow,
  PAGE_FRAME,
  PageHeader,
  SectionCard,
  Select,
  ShineBorder,
  SkeletonStack,
  type KanbanCardData,
  type KanbanColumn,
} from "design-system";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  listOpportunities,
  moveOpportunityStage,
  type OpportunityListItemDto,
} from "../../api/opportunities.js";
import {
  listPipelines,
  type PipelineDto,
  type PipelineStageDto,
  type PipelineStageTone,
} from "../../api/pipelines.js";
import { CreateOpportunityDialog } from "./CreateOpportunityDialog.js";
import { InfoPopover, InfoPopoverField } from "./InfoPopover.js";
import { OpportunityCardContent } from "./OpportunityCard.js";
import { OpportunitySidePanel } from "./OpportunitySidePanel.js";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  dateInputValueToIso,
  formatCloseDate,
  formatCurrencyBRL,
  isoToDateInputValue,
  missingEntryRequirements,
  opportunityRiskLevel,
  opportunityValueNumber,
  outcomeBadge,
} from "./format.js";
import { formatCount, formatPercentFromRatio } from "../../shared/number.js";

type OpportunityView = "kanban" | "tabela";

/**
 * doc 19 Fase 6 (leva 1) — a faixa sai da lista **já carregada**, como em Pessoas (§5.0.7).
 *
 * `emRisco` reusa `opportunityRiskLevel`, exatamente a mesma regra que já pinta o Badge de
 * risco na tabela e no card do Kanban: a faixa não pode discordar da linha que ela resume
 * (mesma disciplina do "Atrasadas" de Tarefas, §5.0.7). `semProximaAcao` conta só entre as
 * ABERTAS — cobrar próxima ação de negócio ganho ou perdido não significa nada.
 */
function resumirCarteiraDeNegocios(opportunities: OpportunityListItemDto[]) {
  const abertas = opportunities.filter((opportunity) => opportunity.stageType === "aberta");
  return {
    total: opportunities.length,
    abertas: abertas.length,
    valorAberto: abertas.reduce(
      (soma, opportunity) => soma + opportunityValueNumber(opportunity),
      0,
    ),
    emRisco: abertas.filter((opportunity) => opportunityRiskLevel(opportunity) !== "none").length,
    semProximaAcao: abertas.filter((opportunity) => !opportunity.nextAction?.trim()).length,
  };
}

interface PendingValidation {
  opportunityId: string;
  targetStageId: string;
  nextAction: string;
  expectedCloseDate: string;
  outcomeReason: string;
}

interface OpportunityKanbanCard extends KanbanCardData {
  opportunity: OpportunityListItemDto;
}

const ALL_FILTER = "todos";

function readQueryFromUrl(): string {
  return new URLSearchParams(window.location.search).get("q") ?? "";
}

function readViewFromUrl(): OpportunityView {
  return new URLSearchParams(window.location.search).get("view") === "tabela" ? "tabela" : "kanban";
}

/**
 * Oportunidades (Fase 3, doc 10 §3) — evolução real do Kanban/tabela do protótipo (Gate C
 * `oportunidades-v1.html`): mesmo layout (Kanban por etapa + tabela alternável, painel
 * lateral, popover de definição de etapa), agora dado real via `GET /opportunities`/
 * `GET /pipelines` — sem `mock-data`, sem cenário de conflito de edição fabricado (o
 * protótipo simulava um conflito de edição concorrente; sem um mecanismo real de
 * detecção de conflito no backend desta fase, essa interação fica de fora, mesmo espírito
 * de "nenhuma fase promete o que não construiu", doc 10 §2 item 9). O conceito de
 * "equipe" (Team) do protótipo também não existe no contrato real — filtro por equipe
 * saiu, só "Responsável" permanece.
 *
 * Colunas do Kanban usam as etapas do pipeline padrão (`isDefault`) — Fase 22 (doc 12 §3/§6)
 * deu ao `AdminPipelinesPage` (`/app/admin/pipelines`) CRUD real de pipeline/etapa e suporte
 * a múltiplos pipelines por organização, mas o Kanban continua deliberadamente dirigido só
 * pelo pipeline marcado `isDefault` — nenhuma mudança estrutural aqui além do badge
 * "Desativada" numa etapa inativa (`stage.isActive`).
 */

/*
 * Shine Border (magicui.design/docs/components/shine-border, código real colado
 * pelo proprietário do produto) — cor por `tone` REAL da etapa (mesmo campo que já
 * decide o `tone` da coluna do Kanban), não por nome da etapa (frágil a rename).
 * "Colorida" nas etapas abertas usa os 3 tons exatos do exemplo "colorful" real do
 * componente (`magicui.design/r/shine-border.json`), não inventados aqui — só
 * Ganha/Perdida usam os tokens semânticos reais do design-system (--success/--danger),
 * que já se adaptam sozinhos aos dois temas.
 */
const SHINE_COLORFUL = ["#A07CFE", "#FE8FB5", "#FFBE7B"];
function shineColorForTone(tone: PipelineStageTone): string | string[] {
  if (tone === "success") return "var(--success)";
  if (tone === "danger") return "var(--danger)";
  return SHINE_COLORFUL;
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc34 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function OpportunitiesPage() {
  const navigate = useNavigate();

  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [pipelinesLoaded, setPipelinesLoaded] = useState(false);
  const [opportunities, setOpportunities] = useState<OpportunityListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar funil vazio */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(readQueryFromUrl);
  const [ownerFilter, setOwnerFilter] = useState(ALL_FILTER);
  const [view, setView] = useState<OpportunityView>(readViewFromUrl);
  const [sidePanelOpportunityId, setSidePanelOpportunityId] = useState<string | null>(null);
  const [pendingValidation, setPendingValidation] = useState<PendingValidation | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  useEffect(() => {
    listPipelines().then(
      (data) => {
        setPipelines(data);
        setPipelinesLoaded(true);
      },
      (erro: unknown) => {
        /*
         * O gate de render exige `pipelinesLoaded`; sem marcar o fim da tentativa aqui, uma
         * falha em `/pipelines` deixava a tela em esqueleto mesmo com as oportunidades já
         * carregadas — duas fontes, um gate só.
         */
        setErroDeCarregamento(mensagemDeCarregamento(erro, "os pipelines"));
        setPipelinesLoaded(true);
      },
    );
  }, []);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`/`EconomicGroupsPage.tsx`/`CompanySearchField.tsx`: busca real
   * debounced em 250ms.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listOpportunities(searchQuery).then(
        (data) => {
          if (cancelled) return;
          setOpportunities(data);
          setErroDeCarregamento(null);
          setLoading(false);
        },
        (erro: unknown) => {
          if (cancelled) return;
          setErroDeCarregamento(mensagemDeCarregamento(erro, "as oportunidades"));
          setLoading(false);
        },
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery]);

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

  const defaultPipeline = pipelines.find((pipeline) => pipeline.isDefault) ?? pipelines[0];
  const stages: PipelineStageDto[] = defaultPipeline
    ? [...defaultPipeline.stages].sort((a, b) => a.order - b.order)
    : [];
  const allStages: PipelineStageDto[] = pipelines.flatMap((pipeline) => pipeline.stages);
  const stageById = (stageId: string) => allStages.find((stage) => stage.id === stageId);

  const ownerOptions = Array.from(
    new Map(
      opportunities
        .filter((opportunity) => opportunity.ownerUserId)
        .map(
          (opportunity) =>
            [
              opportunity.ownerUserId as string,
              opportunity.ownerName ?? (opportunity.ownerUserId as string),
            ] as [string, string],
        ),
    ).entries(),
  );

  const filteredOpportunities = opportunities.filter(
    (opportunity) => ownerFilter === ALL_FILTER || opportunity.ownerUserId === ownerFilter,
  );

  const filtersActive = ownerFilter !== ALL_FILTER;

  function clearFilters() {
    setOwnerFilter(ALL_FILTER);
  }

  function replaceOpportunity(updated: OpportunityListItemDto) {
    setOpportunities((current) =>
      current.map((opportunity) => (opportunity.id === updated.id ? updated : opportunity)),
    );
  }

  function addOpportunity(created: OpportunityListItemDto) {
    setOpportunities((current) => [created, ...current]);
  }

  async function attemptMove(
    opportunityId: string,
    stageId: string,
    extra: { nextAction?: string; expectedCloseDate?: string; outcomeReason?: string },
  ): Promise<boolean> {
    try {
      const updated = await moveOpportunityStage(opportunityId, { stageId, ...extra });
      replaceOpportunity(updated);
      setMoveError(null);
      return true;
    } catch (err) {
      setMoveError(
        err instanceof ApiError ? err.message : "Não foi possível mover a oportunidade.",
      );
      return false;
    }
  }

  function handleCardMove(opportunityId: string, toStageId: string) {
    const opportunity = opportunities.find((candidate) => candidate.id === opportunityId);
    const stage = stageById(toStageId);
    if (!opportunity || !stage || opportunity.stageId === toStageId) return;
    const missing = missingEntryRequirements(opportunity, stage);
    if (missing.length > 0) {
      setPendingValidation({
        opportunityId,
        targetStageId: toStageId,
        nextAction: opportunity.nextAction ?? "",
        expectedCloseDate: isoToDateInputValue(opportunity.expectedCloseDate),
        outcomeReason: "",
      });
      return;
    }
    void attemptMove(opportunityId, toStageId, {});
  }

  async function submitValidation() {
    if (!pendingValidation) return;
    const stage = stageById(pendingValidation.targetStageId);
    if (!stage) return;
    const payload: { nextAction?: string; expectedCloseDate?: string; outcomeReason?: string } = {};
    if (stage.requiresNextAction) {
      if (!pendingValidation.nextAction.trim()) return;
      payload.nextAction = pendingValidation.nextAction.trim();
    }
    if (stage.requiresExpectedCloseDate) {
      const iso = dateInputValueToIso(pendingValidation.expectedCloseDate);
      if (!iso) return;
      payload.expectedCloseDate = iso;
    }
    if (stage.type === "perdida") {
      if (!pendingValidation.outcomeReason.trim()) return;
      payload.outcomeReason = pendingValidation.outcomeReason.trim();
    }
    const success = await attemptMove(pendingValidation.opportunityId, stage.id, payload);
    if (success) setPendingValidation(null);
  }

  function handleOpen360(opportunityId: string) {
    setSidePanelOpportunityId(null);
    void navigate({ to: "/app/opportunities/$opportunityId", params: { opportunityId } });
  }

  const sidePanelOpportunity =
    opportunities.find((opportunity) => opportunity.id === sidePanelOpportunityId) ?? null;

  const kanbanColumns: KanbanColumn[] = stages.map((stage) => {
    const cardsInStage = filteredOpportunities.filter(
      (opportunity) => opportunity.stageId === stage.id,
    );
    const totalValue = cardsInStage.reduce(
      (sum, opportunity) => sum + opportunityValueNumber(opportunity),
      0,
    );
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
    opportunity: OpportunityListItemDto;
  }

  const rows: OpportunityRow[] = filteredOpportunities.map((opportunity) => ({ opportunity }));

  const carteira = resumirCarteiraDeNegocios(opportunities);
  const proporcaoDeAbertas = (parte: number) =>
    carteira.abertas === 0 ? 0 : parte / carteira.abertas;

  const columns: ColumnDef<OpportunityRow>[] = [
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (row) => row.opportunity.name,
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="font-semibold text-text">{row.original.opportunity.name}</span>
          <span className="text-[11px] text-text-muted">
            {row.original.opportunity.companyName}
          </span>
        </span>
      ),
    },
    {
      id: "etapa",
      header: "Etapa",
      accessorFn: (row) => row.opportunity.stageName,
      cell: ({ row }) => {
        const badge = outcomeBadge(row.original.opportunity);
        return badge ? (
          <Badge variant={badge.variant}>{badge.label}</Badge>
        ) : (
          <span>{row.original.opportunity.stageName}</span>
        );
      },
    },
    {
      id: "responsavel",
      header: "Responsável",
      accessorFn: (row) => row.opportunity.ownerName ?? "—",
    },
    {
      id: "valor",
      header: "Valor",
      accessorFn: (row) => opportunityValueNumber(row.opportunity),
      meta: { align: "right" },
      cell: ({ getValue }) => <span>{formatCurrencyBRL(getValue<number>())}</span>,
    },
    {
      id: "fechamento",
      header: "Fechamento",
      accessorFn: (row) => row.opportunity.expectedCloseDate ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">
          {formatCloseDate(row.original.opportunity.expectedCloseDate)}
        </span>
      ),
    },
    {
      id: "proxima",
      header: "Próxima ação",
      accessorFn: (row) => row.opportunity.nextAction ?? row.opportunity.outcomeReason ?? "—",
    },
    {
      id: "risco",
      header: "Risco",
      accessorFn: (row) => opportunityRiskLevel(row.opportunity),
      cell: ({ row }) => {
        const risk = opportunityRiskLevel(row.original.opportunity);
        const badge = (
          <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[risk]}>
            {OPPORTUNITY_RISK_LABEL[risk]}
          </Badge>
        );
        if (risk === "none") return badge;
        return (
          <InfoPopover
            trigger={
              <button type="button" onClick={(event) => event.stopPropagation()}>
                {badge}
              </button>
            }
            triggerLabel={`Ver risco de ${row.original.opportunity.name}`}
          >
            <InfoPopoverField
              label="Risco"
              text={
                (row.original.opportunity.risks ?? []).join(" · ") ||
                "Nenhum risco detalhado registrado."
              }
            />
          </InfoPopover>
        );
      },
    },
  ];

  const targetStage = pendingValidation ? stageById(pendingValidation.targetStageId) : undefined;

  const contagem = opportunities.length;
  const rotuloDeContagem = contagem === 1 ? "negócio" : "negócios";

  return (
    <div className={`w-full ${PAGE_FRAME}`}>
      <PageHeader
        title="Oportunidades"
        subtitle={loading ? "Carregando…" : `${formatCount(contagem)} ${rotuloDeContagem}`}
        actions={
          <>
            <div
              className="inline-flex overflow-hidden rounded-ds border border-border"
              role="group"
              aria-label="Alternar entre tabela e Kanban"
            >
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
            <CreateOpportunityDialog onCreated={addOpportunity} />
          </>
        }
      />

      {loading || opportunities.length === 0 ? null : (
        <SectionCard
          title="Carteira de negócios"
          description="Onde o dinheiro está e o que ainda não tem próximo passo — calculado sobre as oportunidades já carregadas."
          density="compacta"
        >
          <KpiRow columns={4}>
            <KpiCard
              label="Negócios abertos"
              value={formatCount(carteira.abertas)}
              caption={`de ${formatCount(carteira.total)} no total`}
            />
            <KpiCard label="Valor aberto" value={formatCurrencyBRL(carteira.valorAberto)} />
            <KpiCard
              label="Em risco"
              value={formatPercentFromRatio(proporcaoDeAbertas(carteira.emRisco))}
              caption={`${formatCount(carteira.emRisco)} de ${formatCount(carteira.abertas)} abertas`}
              delta={
                carteira.emRisco > 0
                  ? { text: `${formatCount(carteira.emRisco)} para tratar`, trend: "negativo" }
                  : undefined
              }
            />
            <KpiCard
              label="Sem próxima ação"
              value={formatCount(carteira.semProximaAcao)}
              caption="entre as abertas"
            />
          </KpiRow>
        </SectionCard>
      )}

      {moveError ? <InlineError message={moveError} variant="banner" /> : null}

      {loading || !pipelinesLoaded ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : pendingValidation && targetStage ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-ds border border-warning bg-warning-bg px-3.5 py-2.5 font-sans text-xs text-warning">
            <span aria-hidden="true">⚠</span>
            <span>
              A oportunidade "
              {opportunities.find((o) => o.id === pendingValidation.opportunityId)?.name}" não pode
              avançar para {targetStage.name} — faltam dados obrigatórios. Corrija abaixo para
              continuar.
            </span>
          </div>
          <div className="flex max-w-[420px] flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3">
            <h4 className="font-sans text-xs font-semibold text-text">
              Dados obrigatórios para {targetStage.name}
            </h4>
            {targetStage.requiresNextAction ? (
              <label className="flex flex-col gap-1.5 font-sans text-xs">
                <span className="font-medium text-text-soft">Próxima ação</span>
                <Input
                  value={pendingValidation.nextAction}
                  onChange={(event) =>
                    setPendingValidation({ ...pendingValidation, nextAction: event.target.value })
                  }
                  placeholder="Descreva a próxima ação"
                  error={pendingValidation.nextAction.trim().length === 0}
                />
              </label>
            ) : null}
            {targetStage.requiresExpectedCloseDate ? (
              <label className="flex flex-col gap-1.5 font-sans text-xs">
                <span className="font-medium text-text-soft">Previsão de fechamento</span>
                <Input
                  type="date"
                  value={pendingValidation.expectedCloseDate}
                  onChange={(event) =>
                    setPendingValidation({
                      ...pendingValidation,
                      expectedCloseDate: event.target.value,
                    })
                  }
                />
              </label>
            ) : null}
            {targetStage.type === "perdida" ? (
              <label className="flex flex-col gap-1.5 font-sans text-xs">
                <span className="font-medium text-text-soft">Motivo da perda</span>
                <Input
                  value={pendingValidation.outcomeReason}
                  onChange={(event) =>
                    setPendingValidation({
                      ...pendingValidation,
                      outcomeReason: event.target.value,
                    })
                  }
                  placeholder="Descreva o motivo"
                  error={pendingValidation.outcomeReason.trim().length === 0}
                />
              </label>
            ) : null}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPendingValidation(null)}>
                Cancelar
              </Button>
              <Button variant="primary" onClick={() => void submitValidation()}>
                Salvar e avançar
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <FilterBar
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Buscar oportunidade ou empresa…"
            searchLabel="Buscar oportunidades"
          >
            <Select
              aria-label="Filtrar por responsável"
              value={ownerFilter}
              onValueChange={setOwnerFilter}
              options={[
                { value: ALL_FILTER, label: "Responsável: todos" },
                ...ownerOptions.map(([id, name]) => ({ value: id, label: name })),
              ]}
              className="w-44"
            />
            {filtersActive ? (
              <Button variant="secondary" className="h-8 px-2.5 text-xs" onClick={clearFilters}>
                Limpar filtros
              </Button>
            ) : null}
          </FilterBar>

          {opportunities.length === 0 ? (
            <EmptyState
              title="Nenhuma oportunidade cadastrada ainda"
              description="Oportunidades aparecem aqui assim que forem criadas ou convertidas a partir de um lead."
              action={
                <CreateOpportunityDialog
                  onCreated={addOpportunity}
                  triggerLabel="Criar primeira oportunidade"
                />
              }
            />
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
                    {stageById(column.id)?.isActive === false ? (
                      <Badge variant="inactive">Desativada</Badge>
                    ) : null}
                    <InfoPopover
                      trigger={
                        <button
                          type="button"
                          /*
                           * doc 19 Fase 7: o disco mede 14x14 e o alvo tem de medir 24x24
                           * (WCAG 2.5.8). `before:-inset-[5px]` estende a área sensível sem
                           * mexer no desenho — o `relative` é o que faz o pseudo-elemento se
                           * ancorar neste botão, e não no cabeçalho da coluna.
                           */
                          className="relative flex h-3.5 w-3.5 items-center justify-center rounded-full bg-mist text-[9px] font-bold text-accent before:absolute before:-inset-[5px] before:content-['']"
                        >
                          i
                        </button>
                      }
                      triggerLabel={`Definição da etapa ${column.title}`}
                    >
                      {(() => {
                        const stage = stageById(column.id);
                        if (!stage) return null;
                        if (stage.type !== "aberta") {
                          return (
                            <InfoPopoverField label="Fase final" text={stage.exitTrigger ?? "—"} />
                          );
                        }
                        return (
                          <>
                            <InfoPopoverField
                              label="O que acontece"
                              text={stage.description ?? "—"}
                            />
                            <InfoPopoverField
                              label="Gatilho de saída"
                              text={stage.exitTrigger ?? "—"}
                            />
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
              cardAriaLabel={(card) =>
                `${card.opportunity.name}, ${card.opportunity.companyName}, ${formatCurrencyBRL(opportunityValueNumber(card.opportunity))}`
              }
              renderCard={(card) => (
                <>
                  <ShineBorder
                    shineColor={shineColorForTone(stageById(card.columnId)?.tone ?? null)}
                  />
                  <div
                    onClick={() => setSidePanelOpportunityId(card.opportunity.id)}
                    className="cursor-pointer"
                  >
                    <OpportunityCardContent
                      opportunity={card.opportunity}
                      riskLevel={opportunityRiskLevel(card.opportunity)}
                    />
                  </div>
                </>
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
        riskLevel={sidePanelOpportunity ? opportunityRiskLevel(sidePanelOpportunity) : "none"}
        onOpenChange={(open) => !open && setSidePanelOpportunityId(null)}
        onOpen360={handleOpen360}
      />
    </div>
  );
}
