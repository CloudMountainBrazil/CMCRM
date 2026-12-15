import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { sql } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * CRM-CADEIA — migration 0158 (trilha encadeada) num banco NOVO só deste spec: a organização que
 * já tinha trilha ganha um MARCO e as linhas antigas ficam intactas (NINGUÉM APAGA TRILHA); o
 * `down` não apaga linha nenhuma (só tira as colunas da cadeia) e o `up` seguinte recomeça a cadeia.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_audit_chain_0158";
const MIGRATION = "0158_audit_log_hash_chain";

function adminUrl(): string {
  const base = process.env.MIGRATOR_DATABASE_URL;
  if (!base) throw new Error("MIGRATOR_DATABASE_URL ausente");
  return base;
}
function roundtripUrl(): string {
  const url = new URL(adminUrl());
  url.pathname = `/${dbName}`;
  return url.toString();
}
async function adminExec(statement: string): Promise<void> {
  const admin = new Client({ connectionString: adminUrl() });
  await admin.connect();
  try {
    await admin.query(statement);
  } finally {
    await admin.end();
  }
}

describe("migration 0158: marco da cadeia, linhas antigas intactas, round-trip", () => {
  beforeAll(async () => {
    await adminExec(`drop database if exists ${dbName} with (force)`);
    await adminExec(`create database ${dbName}`);
  });
  afterAll(async () => {
    await adminExec(`drop database if exists ${dbName} with (force)`);
  });

  it("organização com trilha antiga: marco + linhas intactas; down não apaga; up recomeça", async () => {
    const pool = createPool(roundtripUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const orgId = randomUUID();
    try {
      const names = (await migrator.getMigrations()).map((m) => m.name);
      const anterior = names[names.indexOf(MIGRATION) - 1]!;
      expect((await migrator.migrateTo(anterior)).error).toBeUndefined();

      const slug = "marco-" + orgId.slice(0, 8);
      await sql`insert into organizations (id, name, slug) values (${orgId}, 'Marco', ${slug})`.execute(
        db,
      );
      const antes = await sql<{ n: string; ultima: Date }>`
        select count(*)::text n, max(created_at) ultima from audit_log where organization_id = ${orgId}`.execute(
        db,
      );
      const nAntes = Number(antes.rows[0]!.n);
      expect(nAntes).toBeGreaterThan(0);
      const idsAntes = (
        await sql<{
          id: string;
          changes: unknown;
        }>`select id, changes from audit_log where organization_id = ${orgId} order by id`.execute(
          db,
        )
      ).rows;

      expect((await migrator.migrateTo(MIGRATION)).error).toBeUndefined();

      const depois = (
        await sql<{ id: string; changes: unknown; chain_seq: string | null; action: string }>`
          select id, changes, chain_seq::text, action from audit_log where organization_id = ${orgId} order by id`.execute(
          db,
        )
      ).rows;
      const antigas = depois.filter((l) => idsAntes.some((a) => a.id === l.id));
      expect(antigas).toHaveLength(nAntes);
      expect(antigas.every((l) => l.chain_seq === null)).toBe(true);
      expect(antigas.map((l) => l.changes)).toEqual(idsAntes.map((a) => a.changes));

      const marcos = depois.filter((l) => l.action === "audit.chain.started");
      expect(marcos).toHaveLength(1);
      expect(marcos[0]!.chain_seq).toBe("1");
      expect(
        (marcos[0]!.changes as { evento: { linhas_anteriores: number; marco: string } }).evento,
      ).toMatchObject({ marco: "inicio_da_cadeia", linhas_anteriores: nAntes });

      // verificação no contexto da organização
      const v = await db.transaction().execute(async (trx) => {
        await sql`select set_config('app.current_org_id', ${orgId}, true)`.execute(trx);
        return (
          await sql<{
            ok: boolean;
            legacy_rows: string;
            checked: string;
          }>`select * from audit_chain_verify()`.execute(trx)
        ).rows[0]!;
      });
      expect(v).toMatchObject({ ok: true, checked: "1", legacy_rows: String(nAntes) });

      const down = await migrator.migrateDown();
      expect(down.error).toBeUndefined();
      const colunas = await sql<{ n: string }>`
        select count(*)::text n from information_schema.columns
         where table_name = 'audit_log' and column_name in ('chain_seq','prev_hash','row_hash','chain_amended')`.execute(
        db,
      );
      expect(colunas.rows[0]!.n).toBe("0");
      const totalDown = await sql<{
        n: string;
      }>`select count(*)::text n from audit_log where organization_id = ${orgId}`.execute(db);
      expect(Number(totalDown.rows[0]!.n)).toBe(nAntes + 1); // nada foi apagado: o marco ficou

      expect((await migrator.migrateUp()).error).toBeUndefined();
      const totalUp = await sql<{
        n: string;
      }>`select count(*)::text n from audit_log where organization_id = ${orgId}`.execute(db);
      expect(Number(totalUp.rows[0]!.n)).toBe(nAntes + 2);
    } finally {
      await db.destroy();
    }
  });
});
