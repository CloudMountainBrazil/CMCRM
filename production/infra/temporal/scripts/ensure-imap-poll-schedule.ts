import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_IMAP_POLL_SCHEDULE_ID ?? "cmcrm-imap-poll";
// Produção real: IMAP não tem push nativo (diferente de Gmail/Graph), então o intervalo real
// é uma escolha de produto (latência aceitável até um e-mail aparecer na fila de
// Comunicações vs. carga no servidor IMAP de cada conexão) — default de 5 min é um ponto de
// partida razoável, configurável via env sem mudar código (mesmo padrão de
// SLA_SWEEP_INTERVAL_SECONDS).
const INTERVAL_SECONDS = Number(process.env.IMAP_POLL_INTERVAL_SECONDS ?? 300);

/** Idempotente — mesmo padrão de `ensure-schedule.ts`/`ensure-heartbeat-schedule.ts`. */
async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });

  try {
    await client.create({
      scheduleId: SCHEDULE_ID,
      spec: { intervals: [{ every: `${INTERVAL_SECONDS}s` }] },
      action: {
        type: "startWorkflow",
        workflowType: "imapPollWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-imap-poll-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-imap-poll-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
