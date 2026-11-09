import "dotenv/config";
import { Connection, ScheduleAlreadyRunning, ScheduleOverlapPolicy, ScheduleClient } from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";
const SCHEDULE_ID = process.env.TEMPORAL_AI_RUN_EXPIRATION_SCHEDULE_ID ?? "cmcrm-ai-run-expiration";
// CMCRM-008 (QA E2E 08/11/2026): diferente da retenção (uma decisão em dias), uma execução
// presa trava a tela de Auditoria de IA/Consumo de IA enquanto não for reconciliada — 10
// minutos é frequente o bastante para não deixar isso visível por muito tempo, sem virar uma
// varredura cara (lê só `ai_runs` acima da janela de abandono, tipicamente nada). Configurável
// por env pelo mesmo motivo dos outros schedules: o e2e precisa observar o efeito sem esperar.
const INTERVAL_SECONDS = Number(process.env.AI_RUN_EXPIRATION_INTERVAL_SECONDS ?? 600);

/**
 * CMCRM-008 (QA E2E 08/11/2026): agendamento da varredura que fecha `ai_runs` presas em
 * 'em_execucao' quando o worker do Temporal morre no meio (a lógica real está em
 * `expireStuckAiRunsActivity`, activities.ts). Idempotente, mesmo desenho de
 * `ensure-health-snapshot-schedule.ts`; `SKIP` como política de sobreposição porque uma
 * varredura ainda em curso não deve ganhar outra em cima.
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
        workflowType: "expireStuckAiRunsWorkflow",
        taskQueue: TASK_QUEUE,
        workflowId: `${SCHEDULE_ID}-run`,
        args: [],
      },
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
    });
    console.log(`[ensure-ai-run-expiration-schedule] Schedule '${SCHEDULE_ID}' criado (intervalo: ${INTERVAL_SECONDS}s)`);
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) {
      console.log(`[ensure-ai-run-expiration-schedule] Schedule '${SCHEDULE_ID}' já existe — nada a fazer`);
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
