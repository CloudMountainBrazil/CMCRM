import "dotenv/config";
import { makeClient } from "../src/workflows/client-helper.js";

// Roda em um processo NOVO, nunca conectado ao que fez o start — prova que o retry (incluindo
// a chamada real à Cloud API dentro da Activity) vive inteiramente no servidor Temporal +
// worker, não na memória de nenhum cliente.
async function main() {
  const workflowId = process.argv[2];
  if (!workflowId) {
    console.error("uso: check-retry-workflow.ts <workflowId>");
    process.exit(1);
  }
  const client = await makeClient();
  const handle = client.workflow.getHandle(workflowId);

  const describeResult = await handle.describe();
  console.log("[check-retry-workflow] status:", describeResult.status.name);

  const result = await handle.result();
  console.log("[check-retry-workflow] resultado:", JSON.stringify(result, null, 2));

  const history = await handle.fetchHistory();
  const attempts = (history.events ?? []).filter((event) => event.activityTaskStartedEventAttributes != null).length;
  console.log(`[check-retry-workflow] tentativas de activity registradas no histórico: ${attempts}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
