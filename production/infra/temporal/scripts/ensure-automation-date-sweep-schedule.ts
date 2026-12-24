import "dotenv/config";
import {
  Connection,
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  ScheduleClient,
} from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID =
  process.env.TEMPORAL_AUTOMATION_DATE_SWEEP_SCHEDULE_ID ?? "cmcrm-automation-date-sweep";
// De hora em hora: cada organização vira o dia no próprio fuso.
const INTERVAL_SECONDS = Number(process.env.AUTOMATION_DATE_SWEEP_INTERVAL_SECONDS ?? 3600);

/**
 * Agendamento do "Quando chegar a data" (`src/automations/date-sweep.ts`). Só enfileira; a ação sai
 * pelo `cmcrm-automation-sweep`. Idempotente, `SKIP` como sobreposição.
 */
async function main() {
  const connection = await Connection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
  });
  const client = new ScheduleClient({
    connection,
    namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
  });

  try {
    await client.create({
      scheduleId: SCHEDULE_ID,
      spec: { intervals: [{ every: `${INTERVAL_SECONDS}s` }] },
      action: {
        type: "startWorkflow",
        workflowType: "automationDateSweepWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [],
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(
      `[ensure-automation-date-sweep-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`,
    );
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(
        `[ensure-automation-date-sweep-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`,
      );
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
