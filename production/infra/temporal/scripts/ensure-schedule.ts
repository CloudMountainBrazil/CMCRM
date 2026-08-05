import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_SLA_SCHEDULE_ID ?? "cmcrm-sla-sweep";
// Produção real: intervalo maior (ex. "1 hour") é o padrão sensato para uma regra de SLA em
// dias — o default curto aqui existe só para o e2e (doc 10 §3, critério "dispara mesmo com a
// aba fechada") não precisar esperar tempo de relógio real longo para observar o efeito;
// configurável via env sem mudar código, mesmo padrão de threshold configurável do módulo
// `companies` (Fase 2, `COMPANIES_IMPORT_MAX_ROWS`).
const INTERVAL_SECONDS = Number(process.env.SLA_SWEEP_INTERVAL_SECONDS ?? 3600);

/**
 * Idempotente: roda uma vez na subida do worker (ver `worker.ts`... na verdade chamado
 * separadamente via `pnpm ensure-schedule`, não pelo próprio worker — manter os dois
 * processos com responsabilidade única, mesmo padrão de `migrate:up` ser um script
 * separado de `dev`/`start` em `packages/db`). Reexecutar não duplica o Schedule
 * (`ScheduleAlreadyRunning` é tratado como sucesso).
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
        workflowType: "slaSweepWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
