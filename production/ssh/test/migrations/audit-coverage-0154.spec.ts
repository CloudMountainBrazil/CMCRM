import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { sql } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * CRM-AUDIT48b — round-trip (up/down/up) da migration 0154 (gatilhos de auditoria das 55 tabelas de
 * tenant). Roda num banco NOVO só deste spec, nunca no `cmcrm_test` compartilhado: o `down` remove os
 * gatilhos e não pode passar por baixo dos outros specs. Confere que o `down` desfaz SÓ o que a 0154
 * fez (a guarda 0149 do audit_log e os gatilhos antigos ficam) e que não mexe em senha de role.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_audit_cov_0154";
const MIGRATION = "0154_audit_coverage_all_tenant_tables";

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
    // `dbName` é constante do módulo (nunca entrada externa); DDL não aceita bind de identificador.

    await admin.query(statement);
  } finally {
    await admin.end();
  }
}

async function senhasDeRole(): Promise<string> {
  const admin = new Client({ connectionString: adminUrl() });
  await admin.connect();
  try {
    const r = await admin.query<{ h: string }>(
      "select md5(string_agg(rolname || coalesce(rolpassword, ''), ',' order by rolname)) as h from pg_authid where rolname like 'cmcrm_%'",
    );
    return r.rows[0]?.h ?? "";
  } finally {
    await admin.end();
  }
}

describe("migration 0154: round-trip up/down/up dos gatilhos de auditoria", () => {
  beforeAll(async () => {
    await adminExec(`drop database if exists ${dbName} with (force)`);
    await adminExec(`create database ${dbName}`);
  });
  afterAll(async () => {
    await adminExec(`drop database if exists ${dbName} with (force)`);
  });

  it("up liga 55 gatilhos + função definer + policy do dono; down remove só isso; up religa", async () => {
    const pool = createPool(roundtripUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const estado = async () => {
      const g = await sql<{ n: string }>`
        select count(*)::text as n from pg_trigger t join pg_proc p on p.oid = t.tgfoid
         where not t.tgisinternal and p.proname = 'audit_log_capture_ext'`.execute(db);
      const f = await sql<{ definer: boolean; cfg: string[] | null }>`
        select prosecdef as definer, proconfig as cfg from pg_proc where proname = 'audit_log_capture_ext'`.execute(
        db,
      );
      const h = await sql<{
        n: string;
      }>`select count(*)::text as n from pg_proc where proname = 'audit_synthetic_entity_id'`.execute(
        db,
      );
      const p = await sql<{
        n: string;
      }>`select count(*)::text as n from pg_policies where policyname = 'audit_log_owner_definer_insert'`.execute(
        db,
      );
      const legado = await sql<{ n: string }>`
        select count(*)::text as n from pg_trigger t join pg_proc p on p.oid = t.tgfoid
         where not t.tgisinternal and p.proname like 'audit_log_capture%' and p.proname <> 'audit_log_capture_ext'`.execute(
        db,
      );
      const guarda = await sql<{
        n: string;
      }>`select count(*)::text as n from pg_trigger where tgrelid = 'audit_log'::regclass and tgname in ('audit_log_guard_delete', 'audit_log_guard_truncate', 'audit_log_guard_update')`.execute(
        db,
      );
      return {
        gatilhos: Number(g.rows[0]?.n),
        funcao: f.rows.map((r) => ({ definer: r.definer, cfg: r.cfg })),
        ajudante: Number(h.rows[0]?.n),
        policy: Number(p.rows[0]?.n),
        legado: Number(legado.rows[0]?.n),
        guarda: Number(guarda.rows[0]?.n),
      };
    };
    try {
      const names = (await migrator.getMigrations()).map((m) => m.name);
      const anterior = names[names.indexOf(MIGRATION) - 1];
      expect(anterior).toBeDefined();
      const base = await migrator.migrateTo(anterior!);
      expect(base.error).toBeUndefined();
      const antes = await estado();
      expect(antes.gatilhos).toBe(0);
      expect(antes.funcao).toEqual([]);
      const senhas = await senhasDeRole();

      const up1 = await migrator.migrateTo(MIGRATION);
      expect(up1.error).toBeUndefined();
      const ligado = await estado();
      expect(ligado.gatilhos).toBe(55);
      expect(ligado.funcao).toEqual([{ definer: true, cfg: ["search_path=pg_catalog, public"] }]);
      expect(ligado.ajudante).toBe(1);
      expect(ligado.policy).toBe(1);
      expect(ligado.legado).toBe(antes.legado);
      expect(ligado.guarda).toBe(antes.guarda);
      expect(await senhasDeRole()).toBe(senhas);

      const down = await migrator.migrateDown();
      expect(down.error).toBeUndefined();
      expect(down.results?.map((r) => [r.migrationName, r.direction, r.status])).toEqual([
        [MIGRATION, "Down", "Success"],
      ]);
      expect(await estado()).toEqual(antes);
      expect(await senhasDeRole()).toBe(senhas);

      const up2 = await migrator.migrateUp();
      expect(up2.error).toBeUndefined();
      expect(await estado()).toEqual(ligado);
    } finally {
      await db.destroy();
    }
  });
});
