import { type ReactNode, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Badge, Button, EmptyState, Input, SkeletonStack, Tabs } from "design-system";
import { getActiveScenarioId, pipeline, type Person, type Stakeholder } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { communicationRoute, formatCurrencyBRL, meetingRoute, opportunityIdFromSlug } from "../today/format";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  STAKEHOLDER_ROLE_LABEL,
  STAKEHOLDER_STANCE_LABEL,
  formatCloseDate,
  formatRelative,
  missingEntryRequirements,
  opportunityRiskLevel,
  opportunityTimelineFor,
  outcomeBadge,
  stageById,
} from "./format";
import { useOpportunitiesData } from "./useOpportunitiesData";

function AccountCard({ title, aiMark, children }: { title: string; aiMark?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {aiMark ? <span className="mr-1 font-bold text-accent">◆</span> : null}
        {title}
      </h4>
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

function ClickableRow({ name, meta, onClick }: { name: string; meta?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 py-0.5 text-left font-sans text-xs hover:text-accent">
      <span className="flex-1 font-semibold text-text">{name}</span>
      {meta ? <span className="text-[11px] text-text-muted">{meta}</span> : null}
    </button>
  );
}

function CardEmpty({ children }: { children: ReactNode }) {
  return <p className="font-sans text-xs text-text-muted">{children}</p>;
}

const OPEN_STAGES_ORDERED = pipeline.stages.filter((stage) => stage.type === "aberta").sort((a, b) => a.order - b.order);

interface DetailOverrides {
  stageId?: string;
  nextAction?: string;
  expectedCloseDate?: string;
}

interface PendingAdvance {
  targetStageId: string;
  nextAction: string;
  expectedCloseDate: string;
}

export function OpportunityDetailPage() {
  const params = useParams({ strict: false }) as { opportunitySlug?: string };
  const data = useOpportunitiesData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const opportunityId = opportunityIdFromSlug(params.opportunitySlug);
  const [overrides, setOverrides] = useState<DetailOverrides>({});
  const [pendingAdvance, setPendingAdvance] = useState<PendingAdvance | null>(null);

  // Reset ao trocar de cenário ou de oportunidade (slug) — mesmo padrão de `CompanyDetailPage`.
  const activeScenarioId = getActiveScenarioId();
  const [resetKey, setResetKey] = useState(`${activeScenarioId}::${opportunityId}`);
  const currentResetKey = `${activeScenarioId}::${opportunityId}`;
  if (resetKey !== currentResetKey) {
    setResetKey(currentResetKey);
    setOverrides({});
    setPendingAdvance(null);
  }

  if (data.loading) {
    return (
      <div className="flex w-full flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  const rawOpportunity = data.opportunities.find((candidate) => candidate.id === opportunityId) ?? null;

  if (!rawOpportunity) {
    return (
      <div className="flex w-full flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Oportunidade não encontrada"
          description="Esta oportunidade não existe no cenário de dados atual."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/opportunities" })}>
              Voltar para Oportunidades
            </Button>
          }
        />
      </div>
    );
  }

  const opportunity = {
    ...rawOpportunity,
    stageId: overrides.stageId ?? rawOpportunity.stageId,
    nextAction: overrides.nextAction ?? rawOpportunity.nextAction,
    expectedCloseDate: overrides.expectedCloseDate ?? rawOpportunity.expectedCloseDate,
  };

  const company = data.companies.find((candidate) => candidate.id === opportunity.companyId);
  const owner = data.users.find((user) => user.id === opportunity.ownerUserId);
  const team = data.teams.find((candidate) => candidate.id === opportunity.teamId);
  const stage = stageById(opportunity.stageId);
  const isClosed = opportunity.status !== "aberta";
  const closedBadge = outcomeBadge(opportunity);
  const riskLevel = opportunityRiskLevel(opportunity, stage);

  const timeline = opportunityTimelineFor(opportunity.id, data.communications, data.meetings);
  const opportunityCommunications = data.communications.filter((communication) => communication.relatedOpportunityId === opportunity.id);
  const opportunityMeetings = data.meetings.filter((meeting) => meeting.opportunityId === opportunity.id);
  const stakeholderPeople: Array<{ stakeholder: Stakeholder; person: Person }> = opportunity.stakeholders
    .map((stakeholder) => ({ stakeholder, person: data.people.find((person) => person.id === stakeholder.personId) }))
    .filter((entry): entry is { stakeholder: Stakeholder; person: Person } => entry.person !== undefined);

  const currentOpenIndex = OPEN_STAGES_ORDERED.findIndex((candidate) => candidate.id === opportunity.stageId);
  const nextStage = currentOpenIndex >= 0 && currentOpenIndex < OPEN_STAGES_ORDERED.length - 1 ? OPEN_STAGES_ORDERED[currentOpenIndex + 1] : undefined;

  function handleAdvance() {
    if (!nextStage) return;
    const missing = missingEntryRequirements(opportunity, nextStage.id);
    if (missing.length > 0) {
      setPendingAdvance({
        targetStageId: nextStage.id,
        nextAction: opportunity.nextAction ?? "",
        expectedCloseDate: opportunity.expectedCloseDate ?? "",
      });
      return;
    }
    setOverrides((current) => ({ ...current, stageId: nextStage.id }));
    showToast(`Avançou para ${nextStage.name}.`);
  }

  function submitAdvance() {
    if (!pendingAdvance) return;
    if (!pendingAdvance.nextAction.trim() || !pendingAdvance.expectedCloseDate.trim()) return;
    setOverrides((current) => ({
      ...current,
      stageId: pendingAdvance.targetStageId,
      nextAction: pendingAdvance.nextAction.trim(),
      expectedCloseDate: pendingAdvance.expectedCloseDate.trim(),
    }));
    showToast(`Avançou para ${stageById(pendingAdvance.targetStageId)?.name}.`);
    setPendingAdvance(null);
  }

  return (
    <div className="flex w-full flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-semibold text-text">
              {opportunity.name} · {company?.name ?? "—"}
            </h1>
            {closedBadge ? <Badge variant={closedBadge.variant}>{closedBadge.label}</Badge> : null}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => showToast("Edição fica fora do escopo deste protótipo.")}>
              Editar
            </Button>
            {!isClosed && nextStage ? (
              <Button variant="primary" onClick={handleAdvance}>
                Avançar
              </Button>
            ) : null}
          </div>
        </div>
        <span className="font-sans text-xs text-text-soft">
          {[stage?.name ?? "—", formatCurrencyBRL(opportunity.value), isClosed ? undefined : `Fechamento ${formatCloseDate(opportunity.expectedCloseDate)}`, owner?.name]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      {closedBadge ? (
        <div className={`rounded-ds border px-3.5 py-2.5 font-sans text-xs ${opportunity.status === "ganha" ? "border-success bg-success-bg text-success" : "border-danger bg-danger-bg text-danger"}`}>
          Oportunidade fechada como {closedBadge.label} — {opportunity.outcomeReason ?? formatCurrencyBRL(opportunity.value)}.
        </div>
      ) : null}

      {pendingAdvance ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-ds border border-warning bg-warning-bg px-3.5 py-2.5 font-sans text-xs text-warning">
            <span aria-hidden="true">⚠</span>
            <span>
              Não foi possível avançar para {stageById(pendingAdvance.targetStageId)?.name} — faltam dados obrigatórios. Corrija abaixo para
              continuar.
            </span>
          </div>
          <div className="flex max-w-[420px] flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3">
            <label className="flex flex-col gap-1.5 font-sans text-xs">
              <span className="font-medium text-text-soft">Próxima ação</span>
              <Input
                value={pendingAdvance.nextAction}
                onChange={(event) => setPendingAdvance({ ...pendingAdvance, nextAction: event.target.value })}
                error={pendingAdvance.nextAction.trim().length === 0}
              />
            </label>
            <label className="flex flex-col gap-1.5 font-sans text-xs">
              <span className="font-medium text-text-soft">Previsão de fechamento</span>
              <Input type="date" value={pendingAdvance.expectedCloseDate} onChange={(event) => setPendingAdvance({ ...pendingAdvance, expectedCloseDate: event.target.value })} />
            </label>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPendingAdvance(null)}>
                Cancelar
              </Button>
              <Button variant="primary" onClick={submitAdvance}>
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
                <AccountCard title="Situação atual" aiMark>
                  {opportunity.latestProposalSummary ? (
                    <p className="font-sans text-xs text-text">{opportunity.latestProposalSummary}</p>
                  ) : (
                    <CardEmpty>Sem resumo de situação registrado para esta oportunidade ainda.</CardEmpty>
                  )}
                </AccountCard>
                <AccountCard title="Detalhes comerciais">
                  <ListRow name="Etapa" meta={stage?.name ?? "—"} />
                  <ListRow name="Valor" meta={formatCurrencyBRL(opportunity.value)} />
                  <ListRow name="Origem" meta={opportunity.origin} />
                  <ListRow name="Equipe" meta={team?.name ?? "—"} />
                </AccountCard>
                <AccountCard title={isClosed ? "Encerramento" : "Próxima ação"}>
                  {isClosed ? (
                    <ListRow name={opportunity.outcomeReason ?? "—"} />
                  ) : opportunity.nextAction ? (
                    <ListRow name={opportunity.nextAction} meta={owner?.name} />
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
                <AccountCard title="Stakeholders">
                  {stakeholderPeople.length === 0 ? (
                    <CardEmpty>Nenhum stakeholder registrado para esta oportunidade ainda.</CardEmpty>
                  ) : (
                    stakeholderPeople
                      .slice(0, 4)
                      .map(({ stakeholder, person }) => <ListRow key={stakeholder.personId} name={person.name} meta={STAKEHOLDER_ROLE_LABEL[stakeholder.role]} />)
                  )}
                </AccountCard>
              </div>
            ),
          },
          {
            value: "stakeholders",
            label: "Stakeholders",
            content:
              stakeholderPeople.length === 0 ? (
                <EmptyState title="Nenhum stakeholder cadastrado" description="Esta oportunidade ainda não tem stakeholders vinculados no CMCRM." />
              ) : (
                <AccountCard title="Stakeholders">
                  {stakeholderPeople.map(({ stakeholder, person }) => (
                    <ListRow
                      key={stakeholder.personId}
                      name={person.name}
                      meta={`${person.title} · ${STAKEHOLDER_ROLE_LABEL[stakeholder.role]} · ${STAKEHOLDER_STANCE_LABEL[stakeholder.stance]}`}
                    />
                  ))}
                </AccountCard>
              ),
          },
          {
            value: "atividades",
            label: "Atividades",
            content:
              timeline.length === 0 ? (
                <EmptyState title="Nenhuma atividade registrada" description="Comunicações e reuniões vinculadas a esta oportunidade aparecem aqui." />
              ) : (
                <AccountCard title="Linha do tempo">
                  <div className="flex flex-col">
                    {timeline.map((item, index) => (
                      <div key={index} className="ml-1 flex gap-3 border-l-2 border-border py-1.5 pl-3.5 last:border-transparent">
                        <span className="font-sans text-[10.5px] text-text-muted">{formatRelative(item.date)}</span>
                        <span className="font-sans text-xs text-text">{item.text}</span>
                      </div>
                    ))}
                  </div>
                </AccountCard>
              ),
          },
          {
            value: "comunicacoes",
            label: "Comunicações",
            content:
              opportunityCommunications.length === 0 ? (
                <EmptyState title="Nenhuma conversa vinculada" description="Comunicações associadas a esta oportunidade aparecem aqui." />
              ) : (
                <AccountCard title="Conversas vinculadas">
                  {opportunityCommunications.map((communication) => (
                    <ClickableRow
                      key={communication.id}
                      name={`${communication.fromLabel} · ${communication.channel === "email" ? "E-mail" : "WhatsApp"}`}
                      meta={formatRelative(communication.receivedAt)}
                      onClick={() => navigate({ to: communicationRoute(communication.id) })}
                    />
                  ))}
                </AccountCard>
              ),
          },
          {
            value: "reunioes",
            label: "Reuniões",
            content:
              opportunityMeetings.length === 0 ? (
                <EmptyState title="Nenhuma reunião vinculada" description="Reuniões associadas a esta oportunidade aparecem aqui." />
              ) : (
                <AccountCard title="Reuniões">
                  {opportunityMeetings.map((meeting) => (
                    <ClickableRow key={meeting.id} name={meeting.title} meta={formatRelative(meeting.scheduledAt)} onClick={() => navigate({ to: meetingRoute(meeting.id) })} />
                  ))}
                </AccountCard>
              ),
          },
          {
            value: "produtos",
            label: "Produtos",
            content: <EmptyState title="Nenhum produto vinculado" description="Este protótipo não modela um catálogo de produtos ou itens da oportunidade." />,
          },
          {
            value: "propostas",
            label: "Propostas",
            content: opportunity.latestProposalSummary ? (
              <AccountCard title="Proposta">
                <p className="font-sans text-xs text-text">{opportunity.latestProposalSummary}</p>
              </AccountCard>
            ) : (
              <EmptyState title="Nenhuma proposta enviada" description="Esta oportunidade ainda não tem proposta registrada no CMCRM." />
            ),
          },
          {
            value: "documentos",
            label: "Documentos",
            content: (
              <EmptyState
                title="Nenhum documento vinculado"
                description="Este protótipo não modela uma entidade de Documento — anexos aparecem hoje só dentro das conversas, na aba Comunicações."
              />
            ),
          },
          {
            value: "presales",
            label: "PreSales",
            content: (
              <EmptyState
                title="Nenhum projeto PreSales vinculado"
                description="Este protótipo não modela a integração com a plataforma PreSales (doc 01 §12.2) — quando implementada, o projeto técnico vinculado aparecerá aqui."
              />
            ),
          },
          {
            value: "historico",
            label: "Histórico",
            content: <EmptyState title="Nenhuma alteração registrada" description="O histórico de alterações de campos desta oportunidade aparecerá aqui." />,
          },
        ]}
      />
    </div>
  );
}
