import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_APPROVAL_DEADLINE_SCHEDULE_ID ?? "cmcrm-approval-deadlines";
const INTERVAL_SECONDS = Number(process.env.APPROVAL_DEADLINE_INTERVAL_SECONDS ?? 900);

/**
 * S-CRM-04: varredura (a cada 15 min) das aprovações de desconto vencidas — escala ao
 * administrador, sem expirar. Idempotente, mesmo desenho de `ensure-analysis-schedule-sweep.ts`.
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
        workflowType: "approvalDeadlineSweepWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [],
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP },
    });
    console.log(`[ensure-approval-deadline-sweep] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-approval-deadline-sweep] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
