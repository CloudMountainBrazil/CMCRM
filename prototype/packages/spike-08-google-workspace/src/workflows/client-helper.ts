import { Connection, Client } from "@temporalio/client";

export async function makeClient(): Promise<Client> {
  const connection = await Connection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
  });
  return new Client({
    connection,
    namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
  });
}

export const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike08-google-workspace";
