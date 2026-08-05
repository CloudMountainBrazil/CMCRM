import "dotenv/config";
import { makeClient, TASK_QUEUE } from "../src/workflows/client-helper.js";

// Mesmo padrão dos Spikes 4/5/7/8: inicia o workflow e SAI IMEDIATAMENTE, simulando o
// encerramento do processo cliente logo após o start. A prova real (doc 09 §3 "renovação") é que
// a subscription se renova sozinha no servidor, sem este processo vivo.
async function main() {
  const subscriptionId = process.argv[2];
  if (!subscriptionId) {
    console.error("uso: start-renewal-workflow.ts <subscriptionId>");
    console.error("Precisa de uma subscription já criada (prove-subscription-create.ts) para ter a expiração real de entrada.");
    process.exit(1);
  }
  const accessToken = process.env.MS_GRAPH_ACCESS_TOKEN;
  const expirationEpochMs = Number(process.env.MS_GRAPH_SUBSCRIPTION_EXPIRATION_MS);
  if (!accessToken || !expirationEpochMs) {
    console.error("defina MS_GRAPH_ACCESS_TOKEN e MS_GRAPH_SUBSCRIPTION_EXPIRATION_MS (saída de prove-subscription-create.ts).");
    process.exit(1);
  }

  const client = await makeClient();
  const workflowId = `microsoft-365-subscription-renewal-${subscriptionId}`;

  const handle = await client.workflow.start("subscriptionRenewalWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [{ subscriptionId, accessToken, expirationEpochMs }],
  });

  console.log(JSON.stringify({ workflowId: handle.workflowId, runId: handle.firstExecutionRunId }));
  console.log(`[start-renewal-workflow] workflow iniciado, processo cliente encerra agora (PID ${process.pid}).`);
  process.exit(0);
}

main();
