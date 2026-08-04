import "dotenv/config";
import { makeClient, TASK_QUEUE } from "../src/client-helper.js";

async function main() {
  const client = await makeClient();
  const callId = `retry-demo-${Date.now()}`;
  const workflowId = `retry-demo-${Date.now()}`;

  const handle = await client.workflow.start("retryDemoWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [callId],
  });

  console.log("[start-retry-demo] workflowId:", handle.workflowId);
  const result = await handle.result();
  console.log("[start-retry-demo] resultado final:", result);

  // Achado real: o Temporal NÃO grava um HistoryEvent por tentativa de activity com retry
  // (só o Scheduled inicial + o Completed/Failed final) — as tentativas intermediárias
  // aparecem como `pendingActivities`/attempt count enquanto a execução está em andamento
  // e nos logs do worker, não como eventos permanentes de histórico. Ver ADR §"Retry".
  const history = await handle.fetchHistory();
  console.log(`[start-retry-demo] total de eventos no histórico: ${(history.events ?? []).length} (Scheduled + Completed, não 1 por tentativa)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
