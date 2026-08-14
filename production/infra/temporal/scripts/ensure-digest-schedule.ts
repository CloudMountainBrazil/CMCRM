import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_DIGEST_SWEEP_SCHEDULE_ID ?? "cmcrm-daily-digest";
const HOUR_UTC = Number(process.env.DIGEST_SWEEP_HOUR_UTC ?? 11);
const MINUTE_UTC = Number(process.env.DIGEST_SWEEP_MINUTE_UTC ?? 0);

/**
 * Fase 7 do doc 14 — digest proativo do Meu Dia, uma vez por dia numa hora fixa da manhã.
 *
 * ⚠ **Diverge de propósito do padrão de `ensure-analysis-schedule-sweep.ts`** (que usa
 * `spec.intervals`, hora nenhuma fixa — só "a cada N segundos" a partir de quando o schedule
 * foi criado). Aqui o pedido é literalmente "uma hora fixa da manhã" — `spec.intervals` não
 * serve para isso (deriva com o momento da criação do schedule, nunca bate 08:00 de verdade).
 * `spec.calendars` é o mecanismo certo do Temporal para "todo dia, às HH:MM" (cron-like).
 *
 * Horário escolhido: **11:00 UTC = 08:00 BRT** (America/Sao_Paulo, UTC-3, sem horário de
 * verão desde 2019) — de manhã cedo o bastante para o digest chegar ANTES do usuário abrir o
 * Meu Dia sozinho (evita a corrida "usuário clica primeiro" documentada em
 * `daily-digest-sweep.ts`), mas depois da meia-noite UTC (21:00 BRT do dia anterior) para não
 * cair no dia errado por causa do fuso.
 *
 * Idempotente, `SKIP` como overlap policy (mesmo motivo dos outros schedules — um ciclo ainda
 * rodando não deve ganhar outro em cima; um digest não é urgente o bastante para justificar
 * `BUFFER_ONE`). Hora/minuto configuráveis por env pelo mesmo motivo de sempre: o e2e precisa
 * observar o efeito sem esperar até amanhã de manhã.
 */
async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });

  try {
    await client.create({
      scheduleId: SCHEDULE_ID,
      spec: { calendars: [{ hour: HOUR_UTC, minute: MINUTE_UTC }] },
      action: {
        type: "startWorkflow",
        workflowType: "dailyDigestSweepWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [],
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP },
    });
    console.log(
      `[ensure-digest-schedule] Schedule '${SCHEDULE_ID}' criado (todo dia às ${HOUR_UTC}:${String(MINUTE_UTC).padStart(2, "0")} UTC)`,
    );
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-digest-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
    } else {
      throw error;
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
