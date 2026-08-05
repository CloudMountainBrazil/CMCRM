import { useNavigate } from "@tanstack/react-router";
import { SkeletonStack } from "design-system";
import { completeTask } from "../../api/tasks.js";
import { formatMeetingDateLabel } from "../meetings/format.js";
import { Panel, PanelEmpty, PanelRow } from "./Panels.js";
import { useMyDayTasks } from "./useMyDayTasks.js";
import { useTodayMeetings } from "./useTodayMeetings.js";

/**
 * Meu Dia (Fase 4, doc 10 §3) — evolução do `TodayPage.tsx` do protótipo. Painéis "Tarefas"
 * (Fase 4, `GET /tasks/me/day`) e "Agenda de hoje" (Fase 6, `GET /meetings/today`) têm dado
 * real, ambos com polling real (doc 06 §3.2). "Aguardando resposta" (communications, Fase 5)
 * segue vazio real — gap conhecido não religado nesta tela, mesma disciplina de nunca fabricar
 * dado (doc 10 §2 item 9). Métricas (StatTile/MeterTile), `NowCard` e Recomendações de IA do
 * protótipo pertencem a módulos de fases futuras (Analytics Fase 11, AI runtime Fase 10) —
 * fora de escopo, não fabricados aqui (decisão registrada em doc 10 §6).
 */
export function TodayPage() {
  const navigate = useNavigate();
  const { data, loading, refetch } = useMyDayTasks();
  const { meetings: todayMeetings } = useTodayMeetings();

  async function handleComplete(taskId: string) {
    await completeTask(taskId);
    refetch();
  }

  const overdue = data?.overdue ?? [];
  const dueToday = data?.dueToday ?? [];
  const pendingCount = overdue.length + dueToday.length;

  return (
    <div className="flex flex-col gap-4 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Meu Dia</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })} · O que precisa da sua atenção agora
        </p>
      </div>

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <div className="rounded-ds border border-border bg-surface px-4 py-3.5">
            <SkeletonStack widths={["40%", "70%"]} />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Panel title="Aguardando resposta" count={0}>
            <PanelEmpty>Disponível na Fase 5 (Comunicações + WhatsApp Cloud API).</PanelEmpty>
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
                    meta={task.companyName ?? task.opportunityName ?? task.personName ?? "Sem vínculo"}
                    actionLabel="Concluir"
                    onAction={() => handleComplete(task.id)}
                  />
                ))}
              </>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
