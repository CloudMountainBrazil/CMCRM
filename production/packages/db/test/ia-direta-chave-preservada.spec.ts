import { fileURLToPath } from "node:url";
import path from "node:path";
import { promises as fs } from "node:fs";
import { config } from "dotenv";
import { afterAll, describe, expect, it } from "vitest";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { sql } from "kysely";
import { createDb, createPool } from "../src/db.js";

/**
 * IA direta desligada (dono, 22/12/2026): a chave de provedor que já estava no banco deixa de ser
 * usada, mas NÃO é apagada pela migração 0167 — apagar é decisão do dono.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.",
  );
}

const pool = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
const db = createDb(pool);
const migrator = new Migrator({
  db,
  provider: new FileMigrationProvider({
    fs,
    path,
    migrationFolder: path.join(here, "..", "migrations"),
  }),
});

afterAll(async () => {
  await sql`delete from platform_iacache`.execute(db);
  await migrator.migrateToLatest();
  await pool.end();
});

describe("0167 com a chave do provedor já guardada", () => {
  it("revoga a configuração e preserva a chave e o par cifrados", async () => {
    const todas = await migrator.getMigrations();
    const i = todas.findIndex((m) => m.name.startsWith("0167_"));
    expect((await migrator.migrateTo(todas[i - 1]!.name)).error).toBeUndefined();
    await sql`delete from platform_iacache`.execute(db);
    await sql`insert into platform_iacache (id, config_status, config_encrypted, private_key_encrypted, public_key_spki)
              values ('singleton', 'active', 'cfg-cifrada', 'privada-cifrada', 'publica')`.execute(
      db,
    );

    expect((await migrator.migrateToLatest()).error).toBeUndefined();

    const r = await sql<Record<string, string>>`
      select config_status, config_encrypted, private_key_encrypted, public_key_spki from platform_iacache
    `.execute(db);
    expect(r.rows).toEqual([
      {
        config_status: "revoked",
        config_encrypted: "cfg-cifrada",
        private_key_encrypted: "privada-cifrada",
        public_key_spki: "publica",
      },
    ]);
  });
});
