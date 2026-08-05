import "dotenv/config";
import { makeClient } from "../src/workflows/client-helper.js";

// Roda em um processo NOVO, nunca conectado ao que fez o start — prova que a renovação (incluindo
// a chamada real ao Graph dentro da Activity) vive inteiramente no servidor Temporal + worker.
async function main() {
  const workflowId = process.argv[2];
  if (!workflowId) {
    console.error("uso: check-renewal-workflow.ts <workflowId>");
    process.exit(1);
  }
  const client = await makeClient();
  const handle = client.workflow.getHandle(workflowId);

  const describeResult = await handle.describe();
  console.log("[check-renewal-workflow] status:", describeResult.status.name);

  const history = await handle.fetchHistory();
  const continueAsNewCount = (history.events ?? []).filter((event) => event.workflowExecutionContinuedAsNewEventAttributes != null).length;
  console.log(`[check-renewal-workflow] renovações já executadas (continueAsNew no histórico): ${continueAsNewCount}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
