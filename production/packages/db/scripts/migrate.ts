import "dotenv/config";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { createDb, createPool } from "../src/db.js";

const here = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const command = process.argv[2];
  if (!command || !["up", "down", "down-all"].includes(command)) {
    console.error("uso: tsx scripts/migrate.ts <up|down|down-all>");
    process.exit(1);
  }

  const connectionString = process.env.MIGRATOR_DATABASE_URL;
  if (!connectionString)
    throw new Error("MIGRATOR_DATABASE_URL ausente (copiar .env.example para .env)");

  const pool = createPool(connectionString, 1);
  const db = createDb(pool);
  const migrator = new Migrator({
    db,
    provider: new FileMigrationProvider({
      fs,
      path,
      migrationFolder: path.join(here, "..", "migrations"),
    }),
  });

  const { error, results } =
    command === "up"
      ? await migrator.migrateToLatest()
      : command === "down"
        ? await migrator.migrateDown()
        : await migrateAllDown(migrator);

  for (const result of results ?? []) {
    const label =
      result.status === "Success" ? "ok" : result.status === "Error" ? "ERRO" : result.status;
    console.log(`[${label}] ${result.migrationName}`);
  }

  await pool.end();

  if (error) {
    console.error(error);
    process.exit(1);
  }
}

async function migrateAllDown(migrator: Migrator) {
  let last;
  for (;;) {
    const result = await migrator.migrateDown();
    if (result.error || result.results?.length === 0) return last ?? result;
    last = result;
  }
}

main();
