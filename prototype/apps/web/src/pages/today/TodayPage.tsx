import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Button, EmptyState, MeterTile, SkeletonStack, StatTile } from "design-system";
import {
  getActiveScenarioId,
  type Recommendation,
  type RecommendationStatus,
  type Task,
  type TaskStatus,
} from "mock-data";
import { useToast } from "../../shell/ToastContext";
import {
  companyInitials,
  companyName,
  communicationRoute,
  formatCurrencyBRL,
  formatDaysAgo,
  formatDeltaPct,
  formatDeltaPts,
  meetingRoute,
  opportunityRoute,
} from "./format";
import { NowCard } from "./NowCard";
import { Panel, PanelEmpty, PanelRow } from "./Panels";
import { RecommendationDetailPanel } from "./RecommendationDetailPanel";
import { RecommendationRow } from "./RecommendationRow";
import { useTodayData } from "./useTodayData";

/*
 * Meu Dia (Fase 6, doc 05 §9.2/§13). Datas de referência fixas (não
 * `Date.now()`) — mesma convenção de `waitingSinceDays` nas fixtures
 * (`packages/mock-data`), evita depender do relógio real em testes e
 * screenshots.
 */
const TODAY_START = new Date("2026-07-28T00:00:00.000Z");
const TODAY_END = new Date("2026-07-29T00:00:00.000Z");

function isOverdue(task: Task, status: TaskStatus): boolean {
  return status !== "concluida" && status !== "cancelada" && new Date(task.dueAt) < TODAY_START;
}

function isDueToday(task: Task): boolean {
  const due = new Date(task.dueAt);
  return due >= TODAY_START && due < TODAY_END;
}

export function TodayPage() {
  const data = useTodayData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [recStatusOverride, setRecStatusOverride] = useState<Record<string, RecommendationStatus>>({});
  const [recNoteOverride, setRecNoteOverride] = useState<Record<string, string>>({});
  const [taskStatusOverride, setTaskStatusOverride] = useState<Record<string, TaskStatus>>({});
  const [extraTasks, setExtraTasks] = useState<Task[]>([]);
  const [openRecommendationId, setOpenRecommendationId] = useState<string | null>(null);

  // Zera os overrides locais quando o cenário muda — "ajustar estado
  // durante a renderização" (padrão recomendado pelo React para resetar
  // estado a partir de uma mudança de prop/id, em vez de `useEffect` +
  // `setState` síncrono, que a regra `set-state-in-effect` do React
  // Compiler rejeita). `useTodayData` já assina `subscribeToScenarioChanges`
  // e força este componente a rerenderizar a cada troca de cenário.
  const activeScenarioId = getActiveScenarioId();
  const [overridesScenarioId, setOverridesScenarioId] = useState(activeScenarioId);
  if (overridesScenarioId !== activeScenarioId) {
    setOverridesScenarioId(activeScenarioId);
    setRecStatusOverride({});
    setRecNoteOverride({});
    setTaskStatusOverride({});
    setExtraTasks([]);
    setOpenRecommendationId(null);
  }

  const recommendations: Recommendation[] = data.recommendations
    .map((recommendation) => ({
      ...recommendation,
      status: recStatusOverride[recommendation.id] ?? recommendation.status,
      reason: recNoteOverride[recommendation.id] ?? recommendation.reason,
    }))
    .filter((recommendation) => recommendation.status === "pendente");

  const tasks: Array<Task & { status: TaskStatus }> = [...data.tasks, ...extraTasks].map((task) => ({
    ...task,
    status: taskStatusOverride[task.id] ?? task.status,
  }));

  const overdueTasks = tasks.filter((task) => isOverdue(task, task.status));
  const todayPendingTasks = tasks.filter((task) => isDueToday(task) && task.status !== "concluida" && task.status !== "cancelada");
  const pendingTaskCount = overdueTasks.length + todayPendingTasks.length;
  const concludedTodayCount = tasks.filter((task) => isDueToday(task) && task.status === "concluida").length;
  const totalDueTodayCount = tasks.filter(isDueToday).length;

  const waitingCommunications = data.communications.filter((communication) => communication.status === "aguardando-resposta");
  const todayMeetings = [...data.meetings]
    .filter((meeting) => meeting.status === "agendada")
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const ambiguousLeads = data.leads.filter((lead) => (lead.ambiguousMatches?.length ?? 0) > 0);

  const allIntegrationsDisconnected = data.integrations.length > 0 && data.integrations.every((integration) => integration.status !== "conectada");
  const aiUnavailable = !data.aiAvailability.available;

  const nextMeeting = todayMeetings[0];
  const openRecommendation = recommendations.find((recommendation) => recommendation.id === openRecommendationId) ?? null;

  function recordLabelFor(recommendation: Recommendation | null): string {
    if (!recommendation) return "";
    return (
      companyName(data.companies, recommendation.relatedCompanyId) ??
      companyName(data.companies, undefined) ??
      "Registro relacionado"
    );
  }

  function dismissRecommendation(recommendation: Recommendation) {
    const kind = recommendation.dismissKind;
    setRecStatusOverride((current) => ({ ...current, [recommendation.id]: kind === "adiar" ? "adiada" : "ignorada" }));
    setOpenRecommendationId((current) => (current === recommendation.id ? null : current));
    showToast(kind === "adiar" ? "Recomendação adiada para amanhã." : "Recomendação ignorada.");
  }

  function executeRecommendation(recommendation: Recommendation) {
    setRecStatusOverride((current) => ({ ...current, [recommendation.id]: "executada" }));
    setOpenRecommendationId((current) => (current === recommendation.id ? null : current));

    if (recommendation.actionKind === "responder") {
      showToast("Abrindo comunicação…");
      navigate({ to: communicationRoute(recommendation.relatedCommunicationId) });
      return;
    }
    if (recommendation.actionKind === "criar-tarefa") {
      const newTask: Task = {
        id: `task-ia-${recommendation.id}`,
        title: recommendation.title,
        assigneeUserId: "user-alvaro",
        priority: recommendation.priority,
        dueAt: "2026-07-28T17:00:00.000Z",
        status: "aberta",
        relatedCompanyId: recommendation.relatedCompanyId,
        relatedOpportunityId: recommendation.relatedOpportunityId,
        origin: "ia",
        createdByUserId: "user-alvaro",
      };
      setExtraTasks((current) => [...current, newTask]);
      showToast("Tarefa criada a partir da recomendação.");
      return;
    }
    showToast("Recomendação marcada como revisada.");
  }

  function saveRecommendationNote(recommendationId: string, note: string) {
    setRecNoteOverride((current) => ({ ...current, [recommendationId]: note }));
    showToast("Alterações salvas.");
  }

  function completeTask(taskId: string) {
    setTaskStatusOverride((current) => ({ ...current, [taskId]: "concluida" }));
    showToast("Tarefa concluída.");
  }

  const tasksPanel = (
    <Panel key="tarefas" title="Tarefas" count={pendingTaskCount}>
      {pendingTaskCount === 0 ? (
        <PanelEmpty>
          {allIntegrationsDisconnected
            ? "Você pode criar tarefas manualmente enquanto não conectar uma integração."
            : "Nenhuma tarefa em aberto para hoje."}
        </PanelEmpty>
      ) : (
        <>
          {overdueTasks.length > 0 ? (
            <PanelRow
              avatarLabel={String(overdueTasks.length)}
              avatarTone="danger"
              name="Atrasadas"
              meta={Array.from(new Set(overdueTasks.map((task) => companyName(data.companies, task.relatedCompanyId)).filter(Boolean))).join(" e ") || "Sem empresa vinculada"}
              actionLabel="Ver"
              onAction={() => navigate({ to: "/app/tasks" })}
            />
          ) : null}
          {todayPendingTasks.slice(0, 4).map((task) => (
            <PanelRow
              key={task.id}
              avatarLabel={task.priority === "alta" ? "!" : "•"}
              avatarTone={task.priority === "alta" ? "danger" : "default"}
              name={task.title}
              meta={companyName(data.companies, task.relatedCompanyId) ?? "Sem empresa vinculada"}
              actionLabel="Concluir"
              onAction={() => completeTask(task.id)}
            />
          ))}
        </>
      )}
    </Panel>
  );

  const panels = [
    {
      key: "aguardando",
      count: waitingCommunications.length,
      node: (
        <Panel key="aguardando" title="Aguardando resposta" count={waitingCommunications.length}>
          {waitingCommunications.map((communication) => (
            <PanelRow
              key={communication.id}
              avatarLabel={companyInitials(companyName(data.companies, communication.relatedCompanyId) ?? communication.fromLabel)}
              name={companyName(data.companies, communication.relatedCompanyId) ?? communication.fromLabel}
              meta={communication.waitingSinceDays ? formatDaysAgo(communication.waitingSinceDays) : "Aguardando resposta"}
              actionLabel="Abrir"
              onAction={() => navigate({ to: communicationRoute(communication.id) })}
            />
          ))}
        </Panel>
      ),
    },
    {
      key: "agenda",
      count: todayMeetings.length,
      node: (
        <Panel key="agenda" title="Agenda de hoje" count={todayMeetings.length}>
          {todayMeetings.map((meeting) => (
            <PanelRow
              key={meeting.id}
              avatarLabel={new Date(meeting.scheduledAt).toLocaleTimeString("pt-BR", { hour: "2-digit", timeZone: "America/Sao_Paulo" })}
              name={meeting.title}
              meta={meeting.briefingReady ? "Briefing pronto" : "Sem briefing"}
              actionLabel={meeting.briefingReady ? "Ver" : "Preparar"}
              onAction={() => navigate({ to: meetingRoute(meeting.id) })}
            />
          ))}
        </Panel>
      ),
    },
    {
      key: "revisoes",
      count: ambiguousLeads.length,
      node: (
        <Panel key="revisoes" title="Revisões pendentes" count={ambiguousLeads.length}>
          {ambiguousLeads.map((lead) => (
            <PanelRow
              key={lead.id}
              avatarLabel="◆"
              name={`${lead.ambiguousMatches?.length ?? 0} associações ambíguas`}
              meta={lead.origin === "whatsapp" ? "WhatsApp" : lead.origin}
              actionLabel="Revisar"
              onAction={() => navigate({ to: "/app/communications" })}
            />
          ))}
        </Panel>
      ),
    },
    { key: "tarefas", count: pendingTaskCount, node: tasksPanel },
  ];

  const visiblePanels = aiUnavailable
    ? panels.filter((panel) => panel.key === "aguardando" || panel.key === "tarefas")
    : panels.filter((panel) => panel.key === "tarefas" || panel.count > 0);

  const gridClass =
    visiblePanels.length >= 4
      ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"
      : visiblePanels.length === 3
        ? "grid-cols-1 sm:grid-cols-3"
        : visiblePanels.length === 2
          ? "grid-cols-1 sm:grid-cols-2"
          : "grid-cols-1";

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-4 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">Meu Dia</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">Terça, 28 de julho · O que precisa da sua atenção agora</p>
        </div>
        {!data.loading && totalDueTodayCount > 0 ? (
          <span className="flex h-7 items-center rounded-full bg-mist px-3 font-sans text-xs font-semibold text-accent">
            {concludedTodayCount} de {totalDueTodayCount} concluídas hoje
          </span>
        ) : null}
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <p className="font-sans text-[13px] text-text-soft">Carregando sua fila de trabalho…</p>
          <div className="rounded-ds border border-border bg-surface px-4 py-3.5">
            <SkeletonStack widths={["40%", "70%"]} />
          </div>
          <div className="rounded-ds border border-border bg-surface px-4 py-3.5">
            <SkeletonStack widths={["30%", "85%", "60%"]} />
          </div>
        </div>
      ) : allIntegrationsDisconnected ? (
        <>
          <div className="rounded-ds border border-mist-strong bg-mist px-5 py-4">
            <h3 className="font-sans text-[13.5px] font-semibold text-text">Conecte suas ferramentas de trabalho</h3>
            <p className="mt-1 max-w-[62ch] font-sans text-xs text-text-soft">
              O Meu Dia fica mais útil quando conectado ao seu e-mail, calendário ou WhatsApp comercial — assim o CMCRM entende o que já
              está acontecendo, sem retrabalho manual.
            </p>
            <Button variant="primary" className="mt-3" onClick={() => navigate({ to: "/app/admin/integrations/google" })}>
              Conectar Google Workspace
            </Button>
          </div>
          {tasksPanel}
        </>
      ) : (
        <>
          {!aiUnavailable ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <StatTile
                label="Pipeline sob sua responsabilidade"
                value={formatCurrencyBRL(data.metrics.pipelineOwned.value)}
                delta={
                  data.metrics.pipelineOwned.deltaPct !== undefined
                    ? { text: formatDeltaPct(data.metrics.pipelineOwned.deltaPct), trend: data.metrics.pipelineOwned.trend }
                    : undefined
                }
                sparklinePoints={data.metrics.pipelineOwned.sparkline}
              />
              <StatTile
                label="Tempo médio de resposta"
                value={`${data.metrics.avgResponseTimeHours.value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`}
                delta={
                  data.metrics.avgResponseTimeHours.deltaPct !== undefined
                    ? { text: formatDeltaPct(data.metrics.avgResponseTimeHours.deltaPct), trend: data.metrics.avgResponseTimeHours.trend }
                    : undefined
                }
                sparklinePoints={data.metrics.avgResponseTimeHours.sparkline}
              />
              <StatTile
                label="Aprovação das recomendações de IA"
                value={`${data.metrics.aiRecommendationApprovalRate.value}%`}
                delta={
                  data.metrics.aiRecommendationApprovalRate.deltaPts !== undefined
                    ? { text: formatDeltaPts(data.metrics.aiRecommendationApprovalRate.deltaPts), trend: data.metrics.aiRecommendationApprovalRate.trend }
                    : undefined
                }
                sparklinePoints={data.metrics.aiRecommendationApprovalRate.sparkline}
              />
              <MeterTile
                label="Cobertura de stakeholders"
                valueLabel={`${Math.round((data.metrics.stakeholderCoverage.coveredCount / (data.metrics.stakeholderCoverage.totalCount || 1)) * 100)}%`}
                pct={(data.metrics.stakeholderCoverage.coveredCount / (data.metrics.stakeholderCoverage.totalCount || 1)) * 100}
                caption={`${data.metrics.stakeholderCoverage.coveredCount} de ${data.metrics.stakeholderCoverage.totalCount} oportunidades com decisor mapeado`}
              />
            </div>
          ) : null}

          {!aiUnavailable && nextMeeting ? (
            <div>
              <div className="mb-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Agora</div>
              <NowCard
                time={nextMeeting.scheduledAt}
                title={nextMeeting.title}
                subtitle={
                  nextMeeting.briefingReady
                    ? `Briefing pronto${nextMeeting.opportunityId ? ` · Oportunidade ${formatCurrencyBRL(data.opportunities.find((o) => o.id === nextMeeting.opportunityId)?.value ?? 0)}` : ""}`
                    : "Sem briefing preparado"
                }
                onOpenBriefing={() => navigate({ to: meetingRoute(nextMeeting.id) })}
                onViewOpportunity={
                  nextMeeting.opportunityId ? () => navigate({ to: opportunityRoute(nextMeeting.opportunityId) }) : undefined
                }
              />
            </div>
          ) : null}

          {aiUnavailable ? (
            <div className="rounded-ds border border-warning bg-warning-bg px-5 py-4">
              <h3 className="font-sans text-[13.5px] font-semibold text-warning">Assistência de IA indisponível</h3>
              <p className="mt-1 max-w-[62ch] font-sans text-xs text-text-soft">
                {data.aiAvailability.reason ??
                  "Você ainda pode responder comunicações, criar tarefas e atualizar oportunidades normalmente. As recomendações automáticas voltam assim que a conexão com o provedor for restabelecida."}
              </p>
            </div>
          ) : recommendations.length === 0 ? (
            <EmptyState
              title="Tudo em dia"
              description="Nenhuma recomendação pendente no momento. Novas prioridades aparecem aqui assim que houver uma comunicação, reunião ou mudança que precise da sua atenção."
            />
          ) : (
            <div>
              <div className="mb-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                Recomendações · {recommendations.length} {recommendations.length === 1 ? "item" : "itens"}
              </div>
              <div className="flex flex-col overflow-hidden rounded-ds border border-border bg-surface">
                {recommendations.map((recommendation) => (
                  <RecommendationRow
                    key={recommendation.id}
                    recommendation={recommendation}
                    recordLabel={recordLabelFor(recommendation)}
                    onOpen={() => setOpenRecommendationId(recommendation.id)}
                    onDismiss={() => dismissRecommendation(recommendation)}
                    onExecute={() => executeRecommendation(recommendation)}
                  />
                ))}
              </div>
            </div>
          )}

          <div className={`grid gap-2.5 ${gridClass}`}>{visiblePanels.map((panel) => panel.node)}</div>
        </>
      )}

      <RecommendationDetailPanel
        recommendation={openRecommendation}
        recordLabel={recordLabelFor(openRecommendation)}
        onOpenChange={(open) => !open && setOpenRecommendationId(null)}
        onExecute={() => openRecommendation && executeRecommendation(openRecommendation)}
        onDismiss={() => openRecommendation && dismissRecommendation(openRecommendation)}
        onSaveNote={(note) => openRecommendation && saveRecommendationNote(openRecommendation.id, note)}
      />
    </div>
  );
}
