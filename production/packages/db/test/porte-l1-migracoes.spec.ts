import path from "node:path";
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";
import { config } from "dotenv";
import { sql } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, createPool } from "../src/db.js";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546).");
}

const db = createDb(createPool(process.env.MIGRATOR_DATABASE_URL, 1));
const migrator = new Migrator({
  db,
  provider: new FileMigrationProvider({
    fs,
    path,
    migrationFolder: path.join(here, "../migrations"),
  }),
});

afterAll(async () => {
  await migrator.migrateToLatest();
  await db.destroy();
});

const coluna = async () =>
  (
    await sql<{ n: string }>`select count(*) as n from information_schema.columns
      where table_name = 'documents' and column_name = 'lead_id'`.execute(db)
  ).rows[0]!.n;

describe("porte L1: ordem das migrações", () => {
  it("banco parado na 0185, com dado, sobe até o fim; volta e sobe de novo", async () => {
    await migrator.migrateToLatest();
    const ate = await migrator.migrateTo("0185_ai_execution_calls");
    expect(ate.error).toBeUndefined();
    expect(await coluna()).toBe("0");
    const org = await db
      .insertInto("organizations")
      .values({ name: "L1 0185", slug: `l1-0185-${Date.now()}` })
      .returning("id")
      .executeTakeFirstOrThrow();
    const sobe = await migrator.migrateToLatest();
    expect(sobe.error).toBeUndefined();
    expect(sobe.results?.map((r) => r.migrationName.slice(0, 4))).toEqual(
      expect.arrayContaining(["0186", "0192", "0193", "0195", "0212"]),
    );
    expect(await coluna()).toBe("1");
    const volta = await migrator.migrateTo("0185_ai_execution_calls");
    expect(volta.error).toBeUndefined();
    expect((await migrator.migrateToLatest()).error).toBeUndefined();
    await db.deleteFrom("organizations").where("id", "=", org.id).execute();
  }, 120_000);

  it("banco que recebeu 0193 sem as 0186-0192 é recusado antes de executar qualquer coisa", async () => {
    const faltam = sql`name >= '0186' and name < '0193'`;
    const { rows } = await sql<{ name: string; timestamp: string }>`
      delete from kysely_migration where ${faltam} returning *`.execute(db);
    try {
      const r = await migrator.migrateToLatest();
      expect(String(r.error)).toMatch(/corrupted migrations/);
      expect(r.results ?? []).toEqual([]);
    } finally {
      for (const m of rows) {
        await sql`insert into kysely_migration (name, timestamp) values (${m.name}, ${m.timestamp})`.execute(
          db,
        );
      }
    }
  });
});
