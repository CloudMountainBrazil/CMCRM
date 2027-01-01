import "dotenv/config";
// Fase 6, item 2 (doc 10 §3): igual a `apps/api/src/main.ts` -- precisa vir ANTES de
// qualquer import que acabe carregando módulos instrumentados (`@temporalio/worker` ->
// `http`, `activities.js` -> `googleapis`/chamadas de integração). `dotenv/config` acima
// é seguro nessa posição (só lê `.env` via `fs`, não carrega nenhum módulo instrumentado).
import "./observability/tracing.js";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities.js";
import { getDb } from "./shared/db.js";
import { iniciarEntregador } from "./presales/entregador.js";
import { activityLoggingInterceptor } from "./observability/activity-logging-interceptor.js";
import { logger } from "./observability/logger.js";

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
  // A saída ao CMPCP vem do banco e começa antes do Temporal: não depende dele.
  iniciarEntregador(getDb(), (erro) => logger.warn({ erro }, "envios ao CMPCP: volta falhou"));

  const connection = await NativeConnection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
  });

  const worker = await Worker.create({
    connection,
    namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
    taskQueue: TASK_QUEUE,
    workflowsPath: new URL("./workflows.ts", import.meta.url).pathname,
    activities,
    // Fase 6, item 1/6: log estruturado automático de toda activity real (ver
    // `observability/activity-logging-interceptor.ts`).
    interceptors: { activity: [activityLoggingInterceptor] },
  });

  logger.info({ task_queue: TASK_QUEUE }, "worker pronto, aguardando tasks");
  await worker.run();
}

main().catch((err) => {
  logger.error(
    { err: err instanceof Error ? err.stack : String(err) },
    "worker encerrou com erro fatal",
  );
  process.exit(1);
});
