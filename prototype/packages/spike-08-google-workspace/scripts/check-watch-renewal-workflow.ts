import "dotenv/config";
import { makeClient } from "../src/workflows/client-helper.js";

// Roda em um processo NOVO, nunca conectado ao que fez o start — prova que a renovação (incluindo
// a chamada real ao Google dentro da Activity) vive inteiramente no servidor Temporal + worker.
// Este workflow nunca retorna (continueAsNew em loop) — describe() é o que faz sentido checar,
// não result() (que só resolveria se o workflow terminasse, o que não deve acontecer aqui).
async function main() {
  const workflowId = process.argv[2];
  if (!workflowId) {
    console.error("uso: check-watch-renewal-workflow.ts <workflowId>");
    process.exit(1);
  }
  const client = await makeClient();
  const handle = client.workflow.getHandle(workflowId);

  const describeResult = await handle.describe();
  console.log("[check-watch-renewal-workflow] status:", describeResult.status.name);

  const history = await handle.fetchHistory();
  const continueAsNewCount = (history.events ?? []).filter((event) => event.workflowExecutionContinuedAsNewEventAttributes != null).length;
  console.log(`[check-watch-renewal-workflow] renovações já executadas (continueAsNew no histórico): ${continueAsNewCount}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
