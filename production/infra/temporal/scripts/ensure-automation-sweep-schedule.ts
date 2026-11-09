import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_AUTOMATION_SWEEP_SCHEDULE_ID ?? "cmcrm-automation-sweep";
// U-CRMB-22 onda 2 (D-AUTOMACOES, dono 09/11/2026): entre "campo preenchido" e "tarefa criada
// pela automação" o usuário espera um atraso perceptível mas curto — mesma ordem de grandeza
// da expiração de ai_runs (10 min), não da retenção (1x por dia). Configurável por env pelo
// mesmo motivo dos outros schedules (QA e2e observa o efeito sem esperar).
const INTERVAL_SECONDS = Number(process.env.AUTOMATION_SWEEP_INTERVAL_SECONDS ?? 60);

/**
 * Agendamento do outbox do motor de automação (lógica real em
 * `infra/temporal/src/automations/sweep.ts`, activity `runAutomationSweepActivity`). Idempotente,
 * mesmo desenho de `ensure-ai-run-expiration-schedule.ts`; `SKIP` como política de sobreposição
 * — uma varredura ainda em curso não deve ganhar outra em cima.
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
        workflowType: "automationSweepWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [],
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-automation-sweep-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-automation-sweep-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
