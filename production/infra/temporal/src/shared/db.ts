import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";

let dbInstance: Kysely<Database> | undefined;

/** O pool da aplicação no worker: activities e o entregador ao CMPCP usam o mesmo. */
export function getDb(): Kysely<Database> {
  if (!dbInstance) {
    const connectionString = process.env.APP_DATABASE_URL;
    if (!connectionString)
      throw new Error(
        "APP_DATABASE_URL ausente (worker do Temporal precisa do mesmo .env do apps/api)",
      );
    dbInstance = createDb(createPool(connectionString, 5));
  }
  return dbInstance;
}
