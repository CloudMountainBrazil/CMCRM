import "dotenv/config";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities.js";

// Mesmo servidor Temporal já validado e rodando no Spike 4 (cmcrm-spike04-temporal,
// 127.0.0.1:7233) - task queue própria (cmcrm-spike05-ai) para não competir com os workflows
// daquele spike, sem subir um segundo cluster Temporal no host de dev (8 GB RAM, já compartilhado
// com Keycloak, Postgres x2 e TwentyCRM).
async function main() {
  const connection = await NativeConnection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
  });

  const worker = await Worker.create({
    connection,
    namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
    taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike05-ai",
    workflowsPath: new URL("./workflows.ts", import.meta.url).pathname,
    activities,
  });

  console.log("[worker-spike05] pronto, aguardando tasks na fila", process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike05-ai");
  await worker.run();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
