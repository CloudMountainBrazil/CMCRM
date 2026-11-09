import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";
import { intervaloRealDoHeartbeatSegundos } from "../src/platform/system-info.js";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_HEARTBEAT_SCHEDULE_ID ?? "cmcrm-cmsaas-heartbeat";
// Contrato real do CMSaaS (ADR 0011 §6, `heartbeat.ts` real): "15-60min". Default de produção
// no meio dessa janela; configurável via env sem mudar código (mesmo padrão de
// `SLA_SWEEP_INTERVAL_SECONDS`) para o e2e/validação manual não precisar esperar 30min reais.
// INT-018 (QA E2E 08/11/2026): fonte única com `system-info.ts` — o heartbeat passou a anunciar
// este MESMO número (`heartbeat_interval_s`) em vez de escrevê-lo à mão separadamente.
const INTERVAL_SECONDS = intervaloRealDoHeartbeatSegundos();

/** Idempotente — mesmo padrão de `ensure-schedule.ts` (Fase 3), script de responsabilidade única, separado do worker. */
async function main() {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new ScheduleClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });

  try {
    await client.create({
      scheduleId: SCHEDULE_ID,
      spec: { intervals: [{ every: `${INTERVAL_SECONDS}s` }] },
      action: {
        type: "startWorkflow",
        workflowType: "cmsaasHeartbeatWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-heartbeat-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-heartbeat-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
