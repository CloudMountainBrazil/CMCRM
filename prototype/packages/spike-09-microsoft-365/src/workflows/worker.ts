import "dotenv/config";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities.js";

// Mesmo servidor Temporal já validado nos Spikes 4/5/7/8 (127.0.0.1:7233) — task queue própria
// (cmcrm-spike09-microsoft-365) para não competir com os workflows daqueles spikes.
async function main() {
  const connection = await NativeConnection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
  });

  const worker = await Worker.create({
    connection,
    namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
    taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike09-microsoft-365",
    workflowsPath: new URL("./workflows.ts", import.meta.url).pathname,
    activities,
  });

  console.log("[worker-spike09] pronto, aguardando tasks na fila", process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike09-microsoft-365");
  await worker.run();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
