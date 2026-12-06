import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

// IAcache (D17, C3) — Schedule do envio do outbox de uso offline (`usage-batch`). Mesmo molde de
// `ensure-heartbeat-schedule.ts`: idempotente, script de responsabilidade única. O envio só
// acontece depois de um heartbeat bem-sucedido (a Activity confere `last_heartbeat_ok`), então o
// intervalo padrão é o do heartbeat; configurável por env sem mudar código.
const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_IACACHE_USAGE_SCHEDULE_ID ?? "cmcrm-iacache-usage-batch";
const INTERVAL_SECONDS = Number(process.env.IACACHE_USAGE_BATCH_INTERVAL_SECONDS) || 1800;

async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });

  try {
    await client.create({
      scheduleId: SCHEDULE_ID,
      spec: { intervals: [{ every: `${INTERVAL_SECONDS}s` }] },
      action: {
        type: "startWorkflow",
        workflowType: "iacacheUsageBatchWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP },
    });
    console.log(`[ensure-usage-batch-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-usage-batch-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
