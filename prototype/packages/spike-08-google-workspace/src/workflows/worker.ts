import "dotenv/config";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities.js";

// Mesmo servidor Temporal já validado e rodando nos Spikes 4/5/7 (127.0.0.1:7233) — task queue
// própria (cmcrm-spike08-google-workspace) para não competir com os workflows daqueles spikes,
// sem subir um segundo cluster Temporal no host de dev.
async function main() {
  const connection = await NativeConnection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
  });

  const worker = await Worker.create({
    connection,
    namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
    taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike08-google-workspace",
    workflowsPath: new URL("./workflows.ts", import.meta.url).pathname,
    activities,
  });

  console.log("[worker-spike08] pronto, aguardando tasks na fila", process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike08-google-workspace");
  await worker.run();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
