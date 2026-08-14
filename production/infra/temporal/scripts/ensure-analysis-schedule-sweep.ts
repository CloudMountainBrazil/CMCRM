import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_ANALYSIS_SWEEP_SCHEDULE_ID ?? "cmcrm-analysis-schedules";
const INTERVAL_SECONDS = Number(process.env.ANALYSIS_SWEEP_INTERVAL_SECONDS ?? 3600);

/**
 * Fase 6 do doc 14 (escopo 3): varredura horária das análises de IA agendadas. Horária, e não diária, porque a cadência mínima é diária e o disparo tem hora marcada (09:00 UTC) — um ciclo diário desalinhado atrasaria a primeira execução em até 24h.
 *
 * Idempotente, mesmo desenho de `ensure-health-snapshot-schedule.ts`; `SKIP` como política de
 * sobreposição porque uma varredura ainda em curso não deve ganhar outra em cima. O intervalo
 * é configurável por env pelo mesmo motivo dos outros schedules: o e2e precisa observar o
 * efeito sem esperar o ciclo real.
 */
async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });

  try {
    await client.create({
      scheduleId: SCHEDULE_ID,
      spec: { intervals: [{ every: `${INTERVAL_SECONDS}s` }] },
      action: {
        type: "startWorkflow",
        workflowType: "analysisScheduleSweepWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [{}],
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP },
    });
    console.log(`[ensure-analysis-schedule-sweep] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-analysis-schedule-sweep] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
