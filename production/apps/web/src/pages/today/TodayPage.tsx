import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { EmptyState, MeterTile, PipelineFunnelChart, SkeletonStack, StatTile } from "design-system";
import { claimCommunication } from "../../api/communications.js";
import { completeTask } from "../../api/tasks.js";
import type { TodayRecommendationDto } from "../../api/today.js";
import { formatMeetingDateLabel } from "../meetings/format.js";
import { formatCurrencyBRL, formatDeltaPct, formatDeltaPts } from "./format.js";
import { MiniCalendarWidget } from "./MiniCalendarWidget.js";
import { NowCard } from "./NowCard.js";
import { Panel, PanelEmpty, PanelRow } from "./Panels.js";
import { RecommendationDetailPanel } from "./RecommendationDetailPanel.js";
import { RecommendationRow } from "./RecommendationRow.js";
import { useMyDayTasks } from "./useMyDayTasks.js";
import { useTodayCalendarEvents } from "./useTodayCalendarEvents.js";
import { useTodayMeetings } from "./useTodayMeetings.js";
import { useTodayMetrics } from "./useTodayMetrics.js";
import { useTodayRecommendations } from "./useTodayRecommendations.js";
import { useTodayReviews } from "./useTodayReviews.js";
import { useWaitingCommunications } from "./useWaitingCommunications.js";

/**
 * Meu Dia (doc 12 §3 Fase 2, "Plano de Fidelidade de Interface") — estrutura completa
 * portada do protótipo/mockup (`design/app-shell-meu-dia-v1.html`): KPIs com sparkline,
 * "Agora" (próxima reunião), "Recomendações" (fila real de IA), e os 4 quadrantes (Aguardando
 * resposta/Agenda de hoje/Revisões pendentes/Tarefas). Todos os painéis já tinham dado real
 * religado em fases anteriores do Gate F, exceto "Aguardando resposta" (existia desde a Fase
 * 5, nunca religado aqui — achado real desta fase) e "Revisões pendentes" (novo). Os 4 KPIs
 * vêm de `GET /today/metrics` (agregação nova, doc 12 §6).
 */
export function TodayPage() {
  const navigate = useNavigate();
  const { data: myDay, loading: tasksLoading, refetch: refetchTasks } = useMyDayTasks();
  const { meetings: todayMeetings } = useTodayMeetings();
  const { events: todayCalendarEvents, loading: calendarEventsLoading } = useTodayCalendarEvents();
  const { data: metrics, loading: metricsLoading } = useTodayMetrics();
  const { recommendations, decide } = useTodayRecommendations();
  const { ambiguousLeads } = useTodayReviews();
  const { communications: waitingCommunications, loading: waitingLoading } =
    useWaitingCommunications();

  const [openRecommendation, setOpenRecommendation] = useState<TodayRecommendationDto | null>(null);

  async function handleComplete(taskId: string) {
    await completeTask(taskId);
    refetchTasks();
  }

  function recordLabelFor(recommendation: TodayRecommendationDto | null): string {
    if (!recommendation) return "";
    return (
      recommendation.relatedOpportunityName ??
      recommendation.relatedLeadName ??
      "Registro relacionado"
    );
  }

  async function executeRecommendation(recommendation: TodayRecommendationDto) {
    await decide(recommendation.approvalId, recommendation.itemId, "aprovado");
    setOpenRecommendation((current) =>
      current?.itemId === recommendation.itemId ? null : current,
    );
  }

  async function dismissRecommendation(recommendation: TodayRecommendationDto) {
    await decide(recommendation.approvalId, recommendation.itemId, "rejeitado");
    setOpenRecommendation((current) =>
      current?.itemId === recommendation.itemId ? null : current,
    );
  }

  const overdue = myDay?.overdue ?? [];
  const dueToday = myDay?.dueToday ?? [];
  const pendingCount = overdue.length + dueToday.length;
  const nextMeeting = todayMeetings[0];

  const loading = tasksLoading || metricsLoading;

  return (
    <div className="flex flex-col gap-4 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Meu Dia</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {new Date().toLocaleDateString("pt-BR", {
            weekday: "long",
            day: "2-digit",
            month: "long",
          })}{" "}
          · O que precisa da sua atenção agora
        </p>
      </div>

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <div className="rounded-ds border border-border bg-surface px-4 py-3.5">
            <SkeletonStack widths={["40%", "70%"]} />
          </div>
        </div>
      ) : (
        <>
          {metrics ? (
            <div className="flex flex-col gap-2.5">
              {metrics.pipelineOwned.funnel.length > 0 ? (
                <div className="rounded-ds border border-border bg-surface px-4 py-3.5">
                  <div className="mb-2 flex items-baseline justify-between">
                    <span className="font-sans text-[10.5px] font-medium text-text-muted">
                      Pipeline sob sua responsabilidade
                    </span>
                    <span className="font-sans text-[15px] font-semibold text-text">
                      {formatCurrencyBRL(metrics.pipelineOwned.value)}
                    </span>
                  </div>
                  <PipelineFunnelChart stages={metrics.pipelineOwned.funnel} />
                </div>
              ) : (
                <StatTile
                  label="Pipeline sob sua responsabilidade"
                  value={formatCurrencyBRL(metrics.pipelineOwned.value)}
                  delta={
                    metrics.pipelineOwned.deltaPct !== undefined
                      ? {
                          text: formatDeltaPct(metrics.pipelineOwned.deltaPct),
                          trend: metrics.pipelineOwned.trend,
                        }
                      : undefined
                  }
                  sparklinePoints={metrics.pipelineOwned.sparkline}
                />
              )}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <StatTile
                  label="Tempo médio de resposta"
                  value={`${metrics.avgResponseTimeHours.value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`}
                  delta={
                    metrics.avgResponseTimeHours.deltaPct !== undefined
                      ? {
                          text: formatDeltaPct(metrics.avgResponseTimeHours.deltaPct),
                          trend: metrics.avgResponseTimeHours.trend,
                        }
                      : undefined
                  }
                  sparklinePoints={metrics.avgResponseTimeHours.sparkline}
                />
                <StatTile
                  label="Aprovação das recomendações de IA"
                  value={`${metrics.aiRecommendationApprovalRate.value}%`}
                  delta={
                    metrics.aiRecommendationApprovalRate.deltaPts !== undefined
                      ? {
                          text: formatDeltaPts(metrics.aiRecommendationApprovalRate.deltaPts),
                          trend: metrics.aiRecommendationApprovalRate.trend,
                        }
                      : undefined
                  }
                  sparklinePoints={metrics.aiRecommendationApprovalRate.sparkline}
                />
                <MeterTile
                  label="Cobertura de stakeholders"
                  valueLabel={`${Math.round((metrics.stakeholderCoverage.coveredCount / (metrics.stakeholderCoverage.totalCount || 1)) * 100)}%`}
                  pct={
                    (metrics.stakeholderCoverage.coveredCount /
                      (metrics.stakeholderCoverage.totalCount || 1)) *
                    100
                  }
                  caption={`${metrics.stakeholderCoverage.coveredCount} de ${metrics.stakeholderCoverage.totalCount} oportunidades com decisor mapeado`}
                />
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-start">
            {nextMeeting ? (
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Agora
                </div>
                <NowCard
                  time={nextMeeting.scheduledAt}
                  title={nextMeeting.title}
                  subtitle={`${nextMeeting.briefingSummary ? "Briefing pronto" : "Sem briefing"} · ${nextMeeting.companyName ?? nextMeeting.opportunityName ?? "Interna"}`}
                  onOpenBriefing={() => navigate({ to: `/app/meetings/${nextMeeting.id}` })}
                  onViewOpportunity={
                    nextMeeting.opportunityId
                      ? () => navigate({ to: `/app/opportunities/${nextMeeting.opportunityId}` })
                      : undefined
                  }
                />
              </div>
            ) : null}
            <MiniCalendarWidget
              meetings={todayMeetings}
              events={todayCalendarEvents}
              loading={calendarEventsLoading}
              onOpenMeeting={(meetingId) => navigate({ to: `/app/meetings/${meetingId}` })}
              onOpenCalendar={() => navigate({ to: "/app/calendar" })}
            />
          </div>

          {recommendations.length > 0 ? (
            <div>
              <div className="mb-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                Recomendações · {recommendations.length}{" "}
                {recommendations.length === 1 ? "item" : "itens"}
              </div>
              <div className="flex flex-col overflow-hidden rounded-ds border border-border bg-surface">
                {recommendations.map((recommendation) => (
                  <RecommendationRow
                    key={recommendation.itemId}
                    recommendation={recommendation}
                    recordLabel={recordLabelFor(recommendation)}
                    onOpen={() => setOpenRecommendation(recommendation)}
                    onDismiss={() => dismissRecommendation(recommendation)}
                    onExecute={() => executeRecommendation(recommendation)}
                  />
                ))}
              </div>
            </div>
          ) : (
            <EmptyState
              title="Nenhuma recomendação pendente"
              description="Novas sugestões da IA aparecem aqui assim que o agente 'Qualidade do CRM' encontrar algo que precise da sua atenção."
            />
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <Panel title="Aguardando resposta" count={waitingCommunications.length}>
              {waitingLoading || waitingCommunications.length === 0 ? (
                <PanelEmpty>Nenhuma comunicação aguardando resposta.</PanelEmpty>
              ) : (
                waitingCommunications.map((communication) => (
                  <PanelRow
                    key={communication.id}
                    avatarLabel="•"
                    name={communication.contactName ?? communication.contactPhone}
                    meta={communication.companyName ?? "Sem empresa vinculada"}
                    actionLabel="Assumir"
                    onAction={() =>
                      claimCommunication(communication.id).then(() =>
                        navigate({ to: "/app/communications" }),
                      )
                    }
                  />
                ))
              )}
            </Panel>
            <Panel title="Agenda de hoje" count={todayMeetings.length}>
              {todayMeetings.length === 0 ? (
                <PanelEmpty>Nenhuma reunião agendada para hoje.</PanelEmpty>
              ) : (
                todayMeetings.map((meeting) => (
                  <PanelRow
                    key={meeting.id}
                    avatarLabel="•"
                    name={meeting.title}
                    meta={`${formatMeetingDateLabel(meeting.scheduledAt)} · ${meeting.companyName ?? "Interna"}`}
                    actionLabel="Ver"
                    onAction={() => navigate({ to: `/app/meetings/${meeting.id}` })}
                  />
                ))
              )}
            </Panel>
            <Panel title="Revisões pendentes" count={ambiguousLeads.length}>
              {ambiguousLeads.length === 0 ? (
                <PanelEmpty>Nenhuma associação ambígua pendente.</PanelEmpty>
              ) : (
                ambiguousLeads.map((lead) => (
                  <PanelRow
                    key={lead.id}
                    avatarLabel="◆"
                    name={`${lead.ambiguousMatches.length} ${lead.ambiguousMatches.length === 1 ? "associação ambígua" : "associações ambíguas"}`}
                    meta={lead.contactName ?? lead.channelHandle}
                    actionLabel="Revisar"
                    onAction={() => navigate({ to: "/app/leads" })}
                  />
                ))
              )}
            </Panel>
            <Panel title="Tarefas" count={pendingCount}>
              {pendingCount === 0 ? (
                <PanelEmpty>Nenhuma tarefa em aberto para hoje.</PanelEmpty>
              ) : (
                <>
                  {overdue.length > 0 ? (
                    <PanelRow
                      avatarLabel={String(overdue.length)}
                      avatarTone="danger"
                      name="Atrasadas"
                      meta={`${overdue.length} ${overdue.length === 1 ? "tarefa atrasada" : "tarefas atrasadas"}`}
                      actionLabel="Ver"
                      onAction={() => navigate({ to: "/app/tasks" })}
                    />
                  ) : null}
                  {dueToday.slice(0, 6).map((task) => (
                    <PanelRow
                      key={task.id}
                      avatarLabel={task.priority === "alta" ? "!" : "•"}
                      avatarTone={task.priority === "alta" ? "danger" : "default"}
                      name={task.title}
                      meta={
                        task.companyName ?? task.opportunityName ?? task.personName ?? "Sem vínculo"
                      }
                      actionLabel="Concluir"
                      onAction={() => handleComplete(task.id)}
                    />
                  ))}
                </>
              )}
            </Panel>
          </div>
        </>
      )}

      <RecommendationDetailPanel
        recommendation={openRecommendation}
        recordLabel={recordLabelFor(openRecommendation)}
        onOpenChange={(open) => !open && setOpenRecommendation(null)}
        onExecute={() => openRecommendation && executeRecommendation(openRecommendation)}
        onDismiss={() => openRecommendation && dismissRecommendation(openRecommendation)}
      />
    </div>
  );
}
