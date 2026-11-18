import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration 0122 (`permission_profiles.data_scope`). O `migrate-lifecycle.spec.ts` roda em banco
 * vazio e só prova o DDL; aqui o estado "antes" tem dados: 5 perfis de sistema e 1 personalizado
 * numa organização. Prova que (1) tudo o que já existia vira `legacy`, (2) perfil inserido depois
 * sem `data_scope` nasce `own`, (3) valor fora de legacy/own é recusado e (4) `down()` remove a
 * coluna. Não prova o código dos serviços (ver `new-profile-scope.spec.ts`).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_migrations_data_scope";

const BEFORE_MIGRATION = "0121_presales_demand_events_details";
const THIS_MIGRATION = "0122_permission_profiles_data_scope";

function adminUrl(): string {
  const base = process.env.MIGRATOR_DATABASE_URL;
  if (!base) throw new Error("MIGRATOR_DATABASE_URL ausente");
  return base;
}

function targetUrl(): string {
  const url = new URL(adminUrl());
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe("migration 0122: permission_profiles.data_scope", () => {
  beforeAll(async () => {
    const admin = new Client({ connectionString: adminUrl() });
    await admin.connect();
    try {
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`drop database if exists ${dbName} with (force)`);
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`create database ${dbName}`);
    } finally {
      await admin.end();
    }
  });

  afterAll(async () => {
    const admin = new Client({ connectionString: adminUrl() });
    await admin.connect();
    try {
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`drop database if exists ${dbName} with (force)`);
    } finally {
      await admin.end();
    }
  });

  it("marca tudo o que existia como legacy, nasce own depois, recusa valor inválido e reverte", async () => {
    const pool = createPool(targetUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    try {
      const before = await migrator.migrateTo(BEFORE_MIGRATION);
      expect(before.error).toBeUndefined();

      const client = new Client({ connectionString: targetUrl() });
      await client.connect();
      try {
        const orgId = (
          await client.query(
            "insert into organizations (name, slug) values ('Alpha', 'alpha') returning id",
          )
        ).rows[0].id as string;
        // Estado "antes", como numa instalação em uso: 5 perfis de sistema e 1 personalizado.
        for (const slug of [
          "executivo-comercial",
          "gestor-comercial",
          "pre-vendas",
          "visualizador",
          "diretor-comercial",
        ]) {
          await client.query(
            "insert into permission_profiles (organization_id, slug, name, capabilities, is_system) values ($1, $2, $2, $3::jsonb, true)",
            [orgId, slug, "[]"],
          );
        }
        await client.query(
          "insert into permission_profiles (organization_id, slug, name, capabilities, is_system) values ($1, 'custom-antigo', 'Custom antigo', $2::jsonb, false)",
          [orgId, "[]"],
        );

        const up = await migrator.migrateTo(THIS_MIGRATION);
        expect(up.error).toBeUndefined();

        const depois = await client.query(
          "select slug, data_scope from permission_profiles where organization_id = $1 order by slug",
          [orgId],
        );
        expect(depois.rows).toHaveLength(6);
        for (const row of depois.rows) expect(row.data_scope).toBe("legacy");

        await client.query(
          "insert into permission_profiles (organization_id, slug, name, capabilities, is_system) values ($1, 'novo', 'Novo', $2::jsonb, false)",
          [orgId, "[]"],
        );
        const novo = await client.query(
          "select data_scope from permission_profiles where slug = 'novo' and organization_id = $1",
          [orgId],
        );
        expect(novo.rows[0].data_scope).toBe("own");

        await expect(
          client.query(
            "insert into permission_profiles (organization_id, slug, name, capabilities, is_system, data_scope) values ($1, 'invalido', 'Inválido', $2::jsonb, false, 'team')",
            [orgId, "[]"],
          ),
        ).rejects.toThrow(/data_scope_check/);

        await client.query("delete from permission_profiles where slug = 'novo'");
        const down = await migrator.migrateTo(BEFORE_MIGRATION);
        expect(down.error).toBeUndefined();
        const colunas = await client.query(
          "select 1 from information_schema.columns where table_name = 'permission_profiles' and column_name = 'data_scope'",
        );
        expect(colunas.rowCount).toBe(0);
      } finally {
        await client.end();
      }
    } finally {
      await db.destroy();
    }
  });
});
