import "dotenv/config";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities.js";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Worker de produção (Fase 3, doc 10 §3) — mesmo shape do worker do Spike 4, apontando para
 * o Temporal real de produção (`infra/temporal`, não o `cmcrm_spike04` efêmero). Critério
 * backend-first (doc 09 §1): este processo pode morrer/reiniciar (deploy, crash) que
 * qualquer `slaSweepWorkflow` já dentro do Schedule continua sendo disparado pelo servidor
 * Temporal — o worker só precisa estar de pé para EXECUTAR a próxima tarefa da fila, não
 * para o Schedule continuar existindo.
 */
async function main() {
  const connection = await NativeConnection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
  });

  const worker = await Worker.create({
    connection,
    namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
    taskQueue: TASK_QUEUE,
    workflowsPath: new URL("./workflows.ts", import.meta.url).pathname,
    activities,
  });

  console.log(`[cmcrm-temporal-worker] pronto, aguardando tasks na fila '${TASK_QUEUE}'`);
  await worker.run();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
