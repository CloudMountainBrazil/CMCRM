import "dotenv/config";
import { makeClient } from "../src/workflows/client-helper.js";

// Roda em um processo NOVO, nunca conectado ao que fez o start - prova que o resultado do agente
// (incluindo a chamada real ao provider de IA) vive inteiramente no servidor Temporal + worker,
// não na memória de nenhum cliente.
async function main() {
  const workflowId = process.argv[2];
  if (!workflowId) {
    console.error("uso: check-durable-agent-run.ts <workflowId>");
    process.exit(1);
  }
  const client = await makeClient();
  const handle = client.workflow.getHandle(workflowId);

  const describeResult = await handle.describe();
  console.log("[check-durable-agent-run] status:", describeResult.status.name);

  const result = await handle.result();
  console.log("[check-durable-agent-run] resultado:", JSON.stringify(result, null, 2));

  const history = await handle.fetchHistory();
  console.log(`[check-durable-agent-run] total de eventos no histórico: ${(history.events ?? []).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
