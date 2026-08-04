import "dotenv/config";
import { makeClient } from "../src/client-helper.js";

// Roda em um processo NOVO (nunca conectado ao processo que fez o start), depois que
// o timer real já teve tempo de disparar — prova que o estado vive inteiramente no
// servidor Temporal, não na memória de nenhum cliente.
async function main() {
  const workflowId = process.argv[2];
  if (!workflowId) {
    console.error("uso: check-backend-first.ts <workflowId>");
    process.exit(1);
  }
  const client = await makeClient();
  const handle = client.workflow.getHandle(workflowId);

  const describeResult = await handle.describe();
  console.log("[check-backend-first] status:", describeResult.status.name);

  const result = await handle.result();
  console.log("[check-backend-first] resultado:", result);

  const history = await handle.fetchHistory();
  console.log(`[check-backend-first] total de eventos no histórico: ${(history.events ?? []).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
