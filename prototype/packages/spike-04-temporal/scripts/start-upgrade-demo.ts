import "dotenv/config";
import { makeClient, TASK_QUEUE } from "../src/client-helper.js";

// uso: start-upgrade-demo.ts old|new [sleepSeconds]
// "old" deve ser chamado ENQUANTO o worker ainda roda o código v1 (sem patched()).
// "new" deve ser chamado só DEPOIS de o worker já ter sido reiniciado com o código v2.
async function main() {
  const tag = process.argv[2];
  if (tag !== "old" && tag !== "new") {
    console.error("uso: start-upgrade-demo.ts old|new [sleepSeconds]");
    process.exit(1);
  }
  const sleepSeconds = Number(process.argv[3] ?? "30");
  const client = await makeClient();
  const workflowId = `upgrade-demo-${tag}`;

  const handle = await client.workflow.start("upgradeDemoWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [sleepSeconds],
  });

  console.log(`[start-upgrade-demo:${tag}] workflowId: ${handle.workflowId}, dormindo ${sleepSeconds}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
