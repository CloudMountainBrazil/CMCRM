import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAPABILITY_CATALOG } from "../../src/modules/permissions/capability.js";
import { SYSTEM_PROFILE_SEEDS } from "../../src/modules/permissions/permission-profiles.service.js";
import * as migration0120 from "../../../../packages/db/migrations/0120_companies_owner_capabilities_and_queue_index.js";

/**
 * Obra 1 (dono da conta), migration 0120: backfill das duas capacidades novas e índice parcial
 * `companies_sem_dono_idx`. Mesmo molde de `permission-profiles-per-organization.spec.ts`: sobe até
 * a 0119 com duas organizações reais (5 perfis de sistema cada, vindos das migrations 0036/0045),
 * acrescenta perfis personalizados e só então aplica a 0120 — o que prova a migração de DADOS, não
 * só o DDL.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_migrations_owner_caps";
const BEFORE = "0119_imap_sync_draft_company_wording";
const AT = "0120_companies_owner_capabilities_and_queue_index";
const QUEUE = "companies.owner.queue";
const REASSIGN = "companies.owner.reassign";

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

async function dropDb(): Promise<void> {
  const admin = new Client({ connectionString: adminUrl() });
  await admin.connect();
  try {
    // eslint-disable-next-line sonarjs/sql-queries
    await admin.query(`drop database if exists ${dbName} with (force)`);
  } finally {
    await admin.end();
  }
}

describe("catálogo de capacidades (Obra 1)", () => {
  it("devolve 8 entradas, com as duas do dono da conta na categoria de empresas", () => {
    expect(CAPABILITY_CATALOG).toHaveLength(8);
    const novas = CAPABILITY_CATALOG.filter((c) => c.key === QUEUE || c.key === REASSIGN);
    expect(novas.map((c) => c.category)).toEqual([
      "Empresas, pessoas e oportunidades",
      "Empresas, pessoas e oportunidades",
    ]);
  });

  it("SYSTEM_PROFILE_SEEDS nasce igual ao backfill: queue em executivo/gestor/diretor, reassign em quem escreve", () => {
    const caps = Object.fromEntries(
      SYSTEM_PROFILE_SEEDS.map((p) => [p.slug, p.capabilities as readonly string[]]),
    );
    for (const slug of ["executivo-comercial", "gestor-comercial", "diretor-comercial"]) {
      expect(caps[slug]).toContain(QUEUE);
      expect(caps[slug]).toContain(REASSIGN);
    }
    expect(caps["pre-vendas"]).toContain(REASSIGN);
    expect(caps["pre-vendas"]).not.toContain(QUEUE);
    expect(caps["visualizador"]).not.toContain(QUEUE);
    expect(caps["visualizador"]).not.toContain(REASSIGN);
  });
});

describe("migration 0120: capacidades de dono da conta + índice de contas sem dono", () => {
  beforeAll(async () => {
    await dropDb();
    const admin = new Client({ connectionString: adminUrl() });
    await admin.connect();
    try {
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`create database ${dbName}`);
    } finally {
      await admin.end();
    }
  });

  afterAll(dropDb);

  it("faz o backfill por capacidade, é idempotente (2×) e o down remove índice e chaves", async () => {
    const pool = createPool(targetUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const client = new Client({ connectionString: targetUrl() });
    try {
      // Duas organizações existem ANTES das migrations 0036/0045, que criam os 5 perfis de sistema.
      const before = await migrator.migrateTo("0035_audit_log_correlation");
      expect(before.error).toBeUndefined();
      await client.connect();
      const orgs: string[] = [];
      for (const slug of ["alpha", "beta"]) {
        const r = await client.query(
          "insert into organizations (name, slug) values ($1, $1) returning id",
          [slug],
        );
        orgs.push(r.rows[0].id as string);
      }
      const upTo = await migrator.migrateTo(BEFORE);
      expect(upTo.error).toBeUndefined();

      // Perfis personalizados: um com business.write (herda reassign), outro sem (não herda nada).
      for (const org of orgs) {
        await client.query(
          `insert into permission_profiles (organization_id, slug, name, capabilities, is_system) values
             ($1, 'custom-escrita', 'Custom escrita', '["business.write"]'::jsonb, false),
             ($1, 'custom-leitura', 'Custom leitura', '["reports.view"]'::jsonb, false)`,
          [org],
        );
      }

      const aplicada = await migrator.migrateTo(AT);
      expect(aplicada.error).toBeUndefined();

      const capsBySlug = async () => {
        const rows = (
          await client.query(
            "select slug, capabilities from permission_profiles order by organization_id, slug",
          )
        ).rows as { slug: string; capabilities: string[] }[];
        return rows;
      };

      const rows = await capsBySlug();
      expect(rows).toHaveLength(14); // 2 organizações × (5 de sistema + 2 personalizados)
      const esperado: Record<string, { queue: boolean; reassign: boolean }> = {
        "executivo-comercial": { queue: true, reassign: true },
        "gestor-comercial": { queue: true, reassign: true },
        "diretor-comercial": { queue: true, reassign: true },
        "pre-vendas": { queue: false, reassign: true },
        visualizador: { queue: false, reassign: false },
        "custom-escrita": { queue: false, reassign: true },
        "custom-leitura": { queue: false, reassign: false },
      };
      for (const row of rows) {
        expect(row.capabilities.includes(QUEUE), `${row.slug} queue`).toBe(
          esperado[row.slug].queue,
        );
        expect(row.capabilities.includes(REASSIGN), `${row.slug} reassign`).toBe(
          esperado[row.slug].reassign,
        );
      }
      // o que o perfil já tinha não se perde
      const exec = rows.find((r) => r.slug === "executivo-comercial");
      expect(exec?.capabilities).toEqual(
        expect.arrayContaining(["business.write", "reports.view", "sales_targets.write"]),
      );

      const indice = await client.query(
        "select indexdef from pg_indexes where indexname = 'companies_sem_dono_idx'",
      );
      expect(indice.rows).toHaveLength(1);
      const def = indice.rows[0].indexdef as string;
      expect(def).toContain("(organization_id, created_at DESC)");
      expect(def).toContain("owner_user_id IS NULL");
      expect(def).toContain("archived_at IS NULL");

      // 2×: rodar o `up` de novo não duplica chave nem falha no índice
      const snapshot = JSON.stringify(rows);
      await migration0120.up(db);
      expect(JSON.stringify(await capsBySlug())).toBe(snapshot);
      for (const row of await capsBySlug()) {
        expect(row.capabilities.filter((c) => c === REASSIGN).length).toBeLessThanOrEqual(1);
        expect(row.capabilities.filter((c) => c === QUEUE).length).toBeLessThanOrEqual(1);
      }

      // down: sem índice e sem as duas chaves em nenhum perfil
      const desfeita = await migrator.migrateTo(BEFORE);
      expect(desfeita.error).toBeUndefined();
      expect(
        (await client.query("select 1 from pg_indexes where indexname = 'companies_sem_dono_idx'"))
          .rows,
      ).toHaveLength(0);
      for (const row of await capsBySlug()) {
        expect(row.capabilities).not.toContain(QUEUE);
        expect(row.capabilities).not.toContain(REASSIGN);
      }
      // o que não é desta migration ficou
      const execDepois = (await capsBySlug()).find((r) => r.slug === "executivo-comercial");
      expect(execDepois?.capabilities.slice().sort()).toEqual([
        "business.write",
        "reports.view",
        "sales_targets.write",
      ]);
    } finally {
      await client.end().catch(() => undefined);
      await db.destroy();
    }
  });
});
