import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_ACCOUNT_HEALTH_SCHEDULE_ID ?? "cmcrm-account-health";
const INTERVAL_SECONDS = Number(process.env.ACCOUNT_HEALTH_INTERVAL_SECONDS ?? 86400);

/**
 * Fase 6 do doc 14 (escopo 1/2): agendamento do snapshot diário de saúde POR CONTA — é o que dá passado ao bloco "contas cujo health score caiu" do Meu Dia.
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
        workflowType: "accountHealthSnapshotWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [{}],
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP },
    });
    console.log(`[ensure-account-health-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-account-health-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
