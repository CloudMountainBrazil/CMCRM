import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_HEALTH_SNAPSHOT_SCHEDULE_ID ?? "cmcrm-pipeline-health";
// A granularidade da série é o DIA (`pipeline_health_snapshots` tem índice único por
// organização/dia), então rodar mais de uma vez só reescreve a linha do dia com uma medição
// mais recente. Configurável por env pelo mesmo motivo dos outros schedules: o e2e precisa
// observar o efeito sem esperar 24h de relógio.
const INTERVAL_SECONDS = Number(process.env.HEALTH_SNAPSHOT_INTERVAL_SECONDS ?? 86400);

/**
 * Fase 5 do doc 14 (escopo 5): agendamento do snapshot diário de saúde do pipeline e qualidade
 * dos dados. Idempotente, mesmo desenho de `ensure-retention-schedule.ts`; `SKIP` como política
 * de sobreposição porque uma varredura ainda em curso não deve ganhar outra em cima.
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
        workflowType: "pipelineHealthSnapshotWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [{}],
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-health-snapshot-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-health-snapshot-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
