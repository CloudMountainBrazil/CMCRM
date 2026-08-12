import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_RETENTION_SCHEDULE_ID ?? "cmcrm-retention-sweep";
// Expurgo por retenção é uma decisão em dias — rodar uma vez por dia é o suficiente e evita
// I/O pesado repetido. Configurável por env (mesmo padrão do schedule de SLA) para o e2e
// poder observar o efeito sem esperar 24h de relógio.
const INTERVAL_SECONDS = Number(process.env.RETENTION_SWEEP_INTERVAL_SECONDS ?? 86400);

/**
 * Fase 1 do doc 14 (LGPD): agendamento do expurgo. Idempotente, mesmo desenho do
 * `ensure-schedule.ts` — `SKIP` como política de sobreposição porque uma varredura que ainda
 * está apagando não deve ganhar uma segunda em cima.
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
        workflowType: "retentionSweepWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [{}],
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-retention-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-retention-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
