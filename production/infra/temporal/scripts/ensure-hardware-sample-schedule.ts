import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

// F11 (01/09/2026) - mesmo padrao de ensure-heartbeat-schedule.ts: script de responsabilidade
// unica, idempotente, separado do worker.
// Decisao do dono, 06/10/2026: amostragem de hardware cai de 1/min para 1/5min -- o banco do
// Temporal fazia 35x mais escrita que o da aplicacao (1,15M atualizacoes vs 33 mil), e esta
// amostragem de minuto em minuto (1.440 execucoes/dia) era a maior fonte. Padrao novo so vale
// para instalacao nova: este script e idempotente-na-existencia (ScheduleAlreadyRunning sai sem
// atualizar nada), entao o schedule ja em producao em dev e demo foi atualizado em paralelo,
// fora deste script, via temporal CLI (temporal schedule update).
const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_HARDWARE_SAMPLE_SCHEDULE_ID ?? "cmcrm-hardware-sample";
const INTERVAL_SECONDS = Number(process.env.HARDWARE_SAMPLE_INTERVAL_SECONDS ?? 300);

async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });

  try {
    await client.create({
      scheduleId: SCHEDULE_ID,
      spec: { intervals: [{ every: `${INTERVAL_SECONDS}s` }] },
      action: {
        type: "startWorkflow",
        workflowType: "hardwareSampleWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-hardware-sample-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-hardware-sample-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
