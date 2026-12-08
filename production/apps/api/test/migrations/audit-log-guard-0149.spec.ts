import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { sql } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * CRM-AUDG2 — round-trip (up/down/up) da migration 0149 (guarda do `audit_log` contra DELETE e
 * TRUNCATE). Roda num banco NOVO so deste spec (`cmcrm_test_audit_guard_0149`), nunca no `cmcrm_test`
 * compartilhado: o `down` volta o audit_log ao estado da 0148 e nao pode passar por baixo dos outros specs.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_audit_guard_0149";
const MIGRATION = "0149_audit_log_delete_truncate_guard";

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
    // `dbName` e constante do modulo (nunca entrada externa); DDL nao aceita bind de identificador.

    await admin.query(statement);
  } finally {
    await admin.end();
  }
}

describe("migration 0149: round-trip up/down/up da guarda do audit_log", () => {
  beforeAll(async () => {
    await adminExec(`drop database if exists ${dbName} with (force)`);
    await adminExec(`create database ${dbName}`);
  });
  afterAll(async () => {
    await adminExec(`drop database if exists ${dbName} with (force)`);
  });

  it("up cria as guardas, down volta ao estado da 0148 e up recria", async () => {
    const pool = createPool(roundtripUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const guardas = async () => {
      const t = await sql<{ tgname: string }>`
        select tgname from pg_trigger
         where tgrelid = 'audit_log'::regclass and tgname in ('audit_log_guard_delete', 'audit_log_guard_truncate')
         order by tgname
      `.execute(db);
      const f = await sql<{ proname: string }>`
        select proname from pg_proc
         where proname in ('audit_log_retention_purge', 'audit_log_subject_purge') order by proname
      `.execute(db);
      const g = await sql<{ n: string }>`
        select count(*)::text as n from information_schema.role_table_grants
         where grantee = 'cmcrm_retention' and table_name = 'audit_log' and privilege_type = 'DELETE'
      `.execute(db);
      return {
        gatilhos: t.rows.map((r) => r.tgname),
        funcoes: f.rows.map((r) => r.proname),
        retentionTemDelete: g.rows[0]!.n === "1",
      };
    };
    const comGuarda = {
      gatilhos: ["audit_log_guard_delete", "audit_log_guard_truncate"],
      funcoes: ["audit_log_retention_purge", "audit_log_subject_purge"],
      retentionTemDelete: false,
    };
    const semGuarda = { gatilhos: [], funcoes: [], retentionTemDelete: true };
    try {
      const names = (await migrator.getMigrations()).map((m) => m.name);
      const anterior = names[names.indexOf(MIGRATION) - 1];
      expect(anterior).toBeDefined();

      const up1 = await migrator.migrateTo(MIGRATION);
      expect(up1.error).toBeUndefined();
      expect(await guardas()).toEqual(comGuarda);
      await expect(sql`truncate audit_log`.execute(db)).rejects.toThrow(/audit_log e imutavel/);

      const down = await migrator.migrateDown();
      expect(down.error).toBeUndefined();
      expect(down.results?.map((r) => [r.migrationName, r.direction, r.status])).toEqual([
        [MIGRATION, "Down", "Success"],
      ]);
      expect(await guardas()).toEqual(semGuarda);

      const up2 = await migrator.migrateUp();
      expect(up2.error).toBeUndefined();
      expect(up2.results?.map((r) => [r.migrationName, r.direction, r.status])).toEqual([
        [MIGRATION, "Up", "Success"],
      ]);
      expect(await guardas()).toEqual(comGuarda);
    } finally {
      await db.destroy();
    }
  });
});
