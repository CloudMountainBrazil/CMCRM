import { type ReactNode, useEffect, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Badge, Button, EmptyState, Input, SkeletonStack, Tabs } from "design-system";
import { ApiError } from "../../api/client.js";
import { getOpportunity, moveOpportunityStage, type OpportunityListItemDto } from "../../api/opportunities.js";
import { listPipelines, type PipelineStageDto } from "../../api/pipelines.js";
import { ActivityTimeline } from "../activities/ActivityTimeline.js";
import { DocumentsPanel } from "../documents/DocumentsPanel.js";
import { ProposalsPanel } from "../proposals/ProposalsPanel.js";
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

function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">{title}</h4>
      {children}
    </div>
  );
}

function ListRow({ name, meta }: { name: string; meta?: string }) {
  return (
    <div className="flex items-center gap-2 py-0.5 font-sans text-xs">
      <span className="flex-1 font-semibold text-text">{name}</span>
      {meta ? <span className="text-[11px] text-text-muted">{meta}</span> : null}
    </div>
  );
}

function CardEmpty({ children }: { children: ReactNode }) {
  return <p className="font-sans text-xs text-text-muted">{children}</p>;
}

/** Empty state real e honesto para abas cujo módulo ainda não existe nesta fase (mesmo padrão de `CompanyDetailPage`). */
function ModuleNotBuiltYet({ moduleLabel, phaseLabel }: { moduleLabel: string; phaseLabel: string }) {
  return <EmptyState title={`${moduleLabel} ainda não existe`} description={`Este módulo entra no Gate F na ${phaseLabel} — nada é fabricado aqui até lá.`} />;
}

interface PendingAdvance {
  targetStageId: string;
  nextAction: string;
  expectedCloseDate: string;
  outcomeReason: string;
}

/**
 * Oportunidade 360 (Fase 3, doc 10 §3) — evolução real de `OpportunityDetailPage.tsx` do
 * protótipo: dado real via `GET /opportunities/:id` + `GET /pipelines` (para achar a
 * próxima etapa aberta e seus requisitos). "Visão geral"/"Detalhes" (Fase 3),
 * "Atividades" (Fase 4), "Documentos" (Fase 6) e, desde esta fase, "Propostas" (Fase 8,
 * `ProposalsPanel`) têm dado real — Stakeholders/Comunicações/Produtos (vínculo direto,
 * fora de uma proposta)/PreSales/Histórico seguem dependendo de módulos/decisões que só
 * existem em fases futuras (mesmo raciocínio de `CompanyDetailPage`, doc 10 §2 item 9):
 * mostram um vazio real, nunca dado fabricado.
 */
export function OpportunityDetailPage() {
  const params = useParams({ strict: false }) as { opportunityId?: string };
  const navigate = useNavigate();
  const opportunityId = params.opportunityId;

  const [opportunity, setOpportunity] = useState<OpportunityListItemDto | null>(null);
  const [stages, setStages] = useState<PipelineStageDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pendingAdvance, setPendingAdvance] = useState<PendingAdvance | null>(null);
  const [advanceError, setAdvanceError] = useState<string | null>(null);

  useEffect(() => {
    if (!opportunityId) return;
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    Promise.all([getOpportunity(opportunityId), listPipelines()])
      .then(([opportunityData, pipelines]) => {
        if (cancelled) return;
        setOpportunity(opportunityData);
        setStages(pipelines.flatMap((pipeline) => pipeline.stages));
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [opportunityId]);

  if (loading) {
    return (
      <div className="flex w-full flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (notFound || !opportunity) {
    return (
      <div className="flex w-full flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Oportunidade não encontrada"
          description="Esta oportunidade não existe ou você não tem acesso a ela."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/opportunities" })}>
              Voltar para Oportunidades
            </Button>
          }
        />
      </div>
    );
  }

  const isClosed = opportunity.status !== "aberta";
  const closedBadge = outcomeBadge(opportunity);
  const riskLevel = opportunityRiskLevel(opportunity);

  const openStagesOrdered = stages.filter((stage) => stage.type === "aberta").sort((a, b) => a.order - b.order);
  const currentOpenIndex = openStagesOrdered.findIndex((candidate) => candidate.id === opportunity.stageId);
  const nextStage = currentOpenIndex >= 0 && currentOpenIndex < openStagesOrdered.length - 1 ? openStagesOrdered[currentOpenIndex + 1] : undefined;

  async function attemptAdvance(stageId: string, extra: { nextAction?: string; expectedCloseDate?: string; outcomeReason?: string }): Promise<boolean> {
    if (!opportunity) return false;
    try {
      const updated = await moveOpportunityStage(opportunity.id, { stageId, ...extra });
      setOpportunity(updated);
      setAdvanceError(null);
      return true;
    } catch (err) {
      setAdvanceError(err instanceof ApiError ? err.message : "Não foi possível avançar a oportunidade.");
      return false;
    }
  }

  function handleAdvance() {
    if (!nextStage || !opportunity) return;
    const missing = missingEntryRequirements(opportunity, nextStage);
    if (missing.length > 0) {
      setPendingAdvance({
        targetStageId: nextStage.id,
        nextAction: opportunity.nextAction ?? "",
        expectedCloseDate: isoToDateInputValue(opportunity.expectedCloseDate),
        outcomeReason: "",
      });
      return;
    }
    void attemptAdvance(nextStage.id, {});
  }

  async function submitAdvance() {
    if (!pendingAdvance) return;
    const stage = stages.find((candidate) => candidate.id === pendingAdvance.targetStageId);
    if (!stage) return;
    const payload: { nextAction?: string; expectedCloseDate?: string; outcomeReason?: string } = {};
    if (stage.requiresNextAction) {
      if (!pendingAdvance.nextAction.trim()) return;
      payload.nextAction = pendingAdvance.nextAction.trim();
    }
    if (stage.requiresExpectedCloseDate) {
      const iso = dateInputValueToIso(pendingAdvance.expectedCloseDate);
      if (!iso) return;
      payload.expectedCloseDate = iso;
    }
    if (stage.type === "perdida") {
      if (!pendingAdvance.outcomeReason.trim()) return;
      payload.outcomeReason = pendingAdvance.outcomeReason.trim();
    }
    const success = await attemptAdvance(stage.id, payload);
    if (success) setPendingAdvance(null);
  }

  return (
    <div className="flex w-full flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-semibold text-text">
              {opportunity.name} · {opportunity.companyName}
            </h1>
            {closedBadge ? <Badge variant={closedBadge.variant}>{closedBadge.label}</Badge> : null}
          </div>
          <div className="flex gap-2">
            {!isClosed && nextStage ? (
              <Button variant="primary" onClick={handleAdvance}>
                Avançar
              </Button>
            ) : null}
          </div>
        </div>
        <span className="font-sans text-xs text-text-soft">
          {[
            opportunity.stageName,
            formatCurrencyBRL(opportunityValueNumber(opportunity)),
            isClosed ? undefined : `Fechamento ${formatCloseDate(opportunity.expectedCloseDate)}`,
            opportunity.ownerName,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      {advanceError ? (
        <div className="flex items-start gap-2.5 rounded-ds border border-danger bg-danger-bg px-3.5 py-2.5 font-sans text-xs text-danger">
          <span aria-hidden="true">⚠</span>
          <span>{advanceError}</span>
        </div>
      ) : null}

      {closedBadge ? (
        <div
          className={`rounded-ds border px-3.5 py-2.5 font-sans text-xs ${opportunity.status === "ganha" ? "border-success bg-success-bg text-success" : "border-danger bg-danger-bg text-danger"}`}
        >
          Oportunidade fechada como {closedBadge.label} — {opportunity.outcomeReason ?? formatCurrencyBRL(opportunityValueNumber(opportunity))}.
        </div>
      ) : null}

      {pendingAdvance ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-ds border border-warning bg-warning-bg px-3.5 py-2.5 font-sans text-xs text-warning">
            <span aria-hidden="true">⚠</span>
            <span>
              Não foi possível avançar para {stages.find((s) => s.id === pendingAdvance.targetStageId)?.name} — faltam dados obrigatórios.
              Corrija abaixo para continuar.
            </span>
          </div>
          <div className="flex max-w-[420px] flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3">
            {(() => {
              const stage = stages.find((s) => s.id === pendingAdvance.targetStageId);
              if (!stage) return null;
              return (
                <>
                  {stage.requiresNextAction ? (
                    <label className="flex flex-col gap-1.5 font-sans text-xs">
                      <span className="font-medium text-text-soft">Próxima ação</span>
                      <Input
                        value={pendingAdvance.nextAction}
                        onChange={(event) => setPendingAdvance({ ...pendingAdvance, nextAction: event.target.value })}
                        error={pendingAdvance.nextAction.trim().length === 0}
                      />
                    </label>
                  ) : null}
                  {stage.requiresExpectedCloseDate ? (
                    <label className="flex flex-col gap-1.5 font-sans text-xs">
                      <span className="font-medium text-text-soft">Previsão de fechamento</span>
                      <Input
                        type="date"
                        value={pendingAdvance.expectedCloseDate}
                        onChange={(event) => setPendingAdvance({ ...pendingAdvance, expectedCloseDate: event.target.value })}
                      />
                    </label>
                  ) : null}
                  {stage.type === "perdida" ? (
                    <label className="flex flex-col gap-1.5 font-sans text-xs">
                      <span className="font-medium text-text-soft">Motivo da perda</span>
                      <Input
                        value={pendingAdvance.outcomeReason}
                        onChange={(event) => setPendingAdvance({ ...pendingAdvance, outcomeReason: event.target.value })}
                        error={pendingAdvance.outcomeReason.trim().length === 0}
                      />
                    </label>
                  ) : null}
                </>
              );
            })()}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPendingAdvance(null)}>
                Cancelar
              </Button>
              <Button variant="primary" onClick={() => void submitAdvance()}>
                Salvar e avançar
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <Tabs
        ariaLabel={`Abas de ${opportunity.name}`}
        items={[
          {
            value: "visao",
            label: "Visão geral",
            content: (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <AccountCard title="Situação atual">
                  {opportunity.latestProposalSummary ? (
                    <p className="font-sans text-xs text-text">{opportunity.latestProposalSummary}</p>
                  ) : (
                    <CardEmpty>Sem resumo de situação registrado para esta oportunidade ainda.</CardEmpty>
                  )}
                </AccountCard>
                <AccountCard title="Detalhes comerciais">
                  <ListRow name="Etapa" meta={opportunity.stageName} />
                  <ListRow name="Valor" meta={formatCurrencyBRL(opportunityValueNumber(opportunity))} />
                  <ListRow name="Origem" meta={opportunity.origin ?? "—"} />
                  {opportunity.presalesUserName ? <ListRow name="Pré-vendas" meta={opportunity.presalesUserName} /> : null}
                </AccountCard>
                <AccountCard title={isClosed ? "Encerramento" : "Próxima ação"}>
                  {isClosed ? (
                    <ListRow name={opportunity.outcomeReason ?? "—"} />
                  ) : opportunity.nextAction ? (
                    <ListRow name={opportunity.nextAction} meta={opportunity.ownerName ?? undefined} />
                  ) : (
                    <CardEmpty>Nenhuma próxima ação registrada.</CardEmpty>
                  )}
                </AccountCard>
                <AccountCard title="Riscos">
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Nível</span>
                    <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[riskLevel]}>{OPPORTUNITY_RISK_LABEL[riskLevel]}</Badge>
                  </div>
                  {opportunity.risks && opportunity.risks.length > 0 ? (
                    opportunity.risks.map((risk, index) => (
                      <div key={index} className="flex items-start gap-1.5 font-sans text-xs text-warning">
                        <span aria-hidden="true">⚠</span>
                        <span>{risk}</span>
                      </div>
                    ))
                  ) : (
                    <CardEmpty>Nenhum risco registrado no momento.</CardEmpty>
                  )}
                </AccountCard>
              </div>
            ),
          },
          {
            value: "stakeholders",
            label: "Stakeholders",
            content: <ModuleNotBuiltYet moduleLabel="Stakeholders" phaseLabel="uma fase futura (não atribuída no doc 10 §3 atual)" />,
          },
          { value: "atividades", label: "Atividades", content: <ActivityTimeline opportunityId={opportunityId} /> },
          { value: "comunicacoes", label: "Comunicações", content: <ModuleNotBuiltYet moduleLabel="Comunicações" phaseLabel="Fase 5" /> },
          { value: "documentos", label: "Documentos", content: <DocumentsPanel opportunityId={opportunityId} /> },
          {
            value: "produtos",
            label: "Produtos",
            content: <ModuleNotBuiltYet moduleLabel="Produtos vinculados diretamente a esta oportunidade (fora de uma proposta)" phaseLabel="uma fase futura (não atribuída no doc 10 §3 atual — o catálogo real existe desde a Fase 8, mas só é consultado via a aba Propostas)" />,
          },
          {
            value: "propostas",
            label: "Propostas",
            content: (
              <ProposalsPanel
                opportunityId={opportunityId}
                onSummaryChanged={() => {
                  if (opportunityId) getOpportunity(opportunityId).then(setOpportunity);
                }}
              />
            ),
          },
          { value: "presales", label: "PreSales", content: <ModuleNotBuiltYet moduleLabel="Integração PreSales" phaseLabel="uma fase futura (doc 01 §12.2)" /> },
          { value: "historico", label: "Histórico", content: <ModuleNotBuiltYet moduleLabel="Trilha de auditoria" phaseLabel="Fase 11" /> },
        ]}
      />
    </div>
  );
}
