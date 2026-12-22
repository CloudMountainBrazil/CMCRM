import "dotenv/config";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";
import { FileMigrationProvider } from "kysely/migration";
import { migrateWithLimits, type MigrationCommand } from "../src/migrate-limits.js";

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

  // lock_timeout, statement_timeout e novas tentativas: ver src/migrate-limits.ts.
  const { error, results } = await migrateWithLimits({
    connectionString,
    command: command as MigrationCommand,
    migrator: {
      provider: new FileMigrationProvider({
        fs,
        path,
        migrationFolder: path.join(here, "..", "migrations"),
      }),
    },
  });

  for (const result of results ?? []) {
    const label =
      result.status === "Success" ? "ok" : result.status === "Error" ? "ERRO" : result.status;
    console.log(`[${label}] ${result.migrationName}`);
  }

  if (error) {
    console.error(error);
    process.exit(1);
  }
}

main();
