import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Fase 1 do doc 14 — o risco nomeado no §2 ("migração dos 4 perfis existentes para o modelo
 * novo sem quebrar organizações atuais"). O `migrate-lifecycle.spec.ts` roda contra um banco
 * VAZIO: prova que o DDL da 0036 aplica e reverte, mas não toca na parte perigosa, que é a
 * migração de DADOS. Este spec cria um estado realista ANTES da 0036 (duas organizações, com
 * usuários já apontando para perfis do catálogo global) e verifica, depois da migração, que:
 *
 *  1. cada organização ficou com os seus 4 perfis próprios;
 *  2. nenhum usuário perdeu o perfil, e cada um aponta para o clone da PRÓPRIA organização
 *     (o modo de falhar silenciosamente aqui seria religar todo mundo no clone da primeira
 *     organização — passaria a FK e vazaria perfil entre tenants);
 *  3. as capabilities reproduzem exatamente o que os 4 guards hardcoded concediam;
 *  4. o catálogo global antigo não sobrou.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_migrations_profiles";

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

/** Última migration antes da 0036 — o estado "antes" que precisa sobreviver à migração. */
const BEFORE_MIGRATION = "0035_audit_log_correlation";

describe("migration 0036: perfis de permissão por organização", () => {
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

  it("religa usuários de duas organizações ao clone da própria organização, com as capabilities equivalentes ao comportamento hardcoded", async () => {
    const pool = createPool(targetUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    try {
      const upTo = await migrator.migrateTo(BEFORE_MIGRATION);
      expect(upTo.error).toBeUndefined();

      const client = new Client({ connectionString: targetUrl() });
      await client.connect();
      try {
        // Estado "antes": duas organizações reais, cada uma com dois usuários em perfis
        // diferentes do catálogo global.
        const orgA = (
          await client.query(
            "insert into organizations (name, slug) values ('Alpha', 'alpha') returning id",
          )
        ).rows[0].id as string;
        const orgB = (
          await client.query(
            "insert into organizations (name, slug) values ('Beta', 'beta') returning id",
          )
        ).rows[0].id as string;

        const profileId = async (slug: string) =>
          (await client.query("select id from permission_profiles where slug = $1", [slug])).rows[0]
            .id as string;
        const gestor = await profileId("gestor-comercial");
        const visualizador = await profileId("visualizador");
        const executivo = await profileId("executivo-comercial");

        await client.query(
          `insert into users (organization_id, email, name, role, status, permission_profile_id) values
             ($1, 'gestora@alpha.test', 'Gestora Alpha', 'member', 'ativo', $3),
             ($1, 'leitor@alpha.test', 'Leitor Alpha', 'member', 'ativo', $4),
             ($2, 'exec@beta.test', 'Exec Beta', 'member', 'ativo', $5),
             ($2, 'admin@beta.test', 'Admin Beta', 'org_admin', 'ativo', null)`,
          [orgA, orgB, gestor, visualizador, executivo],
        );

        const rest = await migrator.migrateToLatest();
        expect(rest.error).toBeUndefined();

        // 1. cada organização com os seus 4 perfis, todos marcados como de sistema
        const porOrg = await client.query(
          "select organization_id, count(*)::int as total, bool_and(is_system) as todos_sistema from permission_profiles group by organization_id order by organization_id",
        );
        expect(porOrg.rows).toHaveLength(2);
        for (const row of porOrg.rows) {
          // Fase 3 (doc 14 §2, escopo 5): 5 perfis de sistema, não 4 — "Diretor Comercial" nasceu
          // junto com a segunda alçada de aprovação (migration 0045), porque sem alguém que
          // possua `approvals.decide.exception` a faixa de exceção seria inalcançável.
          expect(row.total).toBe(5);
          expect(row.todos_sistema).toBe(true);
        }

        // 2. nenhum usuário perdeu o perfil, e ninguém aponta para fora da própria organização
        const vinculos = await client.query(
          `select u.email, u.organization_id as user_org, p.organization_id as profile_org, p.slug
             from users u join permission_profiles p on p.id = u.permission_profile_id
            order by u.email`,
        );
        expect(vinculos.rows).toHaveLength(3); // o org_admin nunca teve perfil
        for (const row of vinculos.rows) {
          expect(row.profile_org).toBe(row.user_org);
        }
        expect(vinculos.rows.map((r) => `${r.email}:${r.slug}`)).toEqual([
          "exec@beta.test:executivo-comercial",
          "gestora@alpha.test:gestor-comercial",
          "leitor@alpha.test:visualizador",
        ]);

        // 3. capabilities equivalentes ao que os guards concediam por slug
        const caps = await client.query(
          "select distinct slug, capabilities from permission_profiles order by slug",
        );
        const bySlug = Object.fromEntries(
          caps.rows.map((r) => [r.slug as string, (r.capabilities as string[]).slice().sort()]),
        );
        // Obra 1 (migration 0120): `reassign` acompanha `business.write`; `queue` só nos perfis
        // de sistema executivo e gestor (o spec 0120-companies-owner-capabilities cobre o resto).
        expect(bySlug["executivo-comercial"]).toEqual([
          "business.write",
          "companies.owner.queue",
          "companies.owner.reassign",
          "reports.view",
          "sales_targets.write",
        ]);
        expect(bySlug["gestor-comercial"]).toEqual([
          "ai.governance",
          "approvals.decide",
          "business.write",
          "companies.owner.queue",
          "companies.owner.reassign",
          "reports.view",
        ]);
        expect(bySlug["pre-vendas"]).toEqual([
          "business.write",
          "companies.owner.reassign",
          "reports.view",
        ]);
        expect(bySlug["visualizador"]).toEqual(["reports.view"]);

        // 4. o catálogo global antigo não sobrou
        const globais = await client.query(
          "select count(*)::int as total from permission_profiles where organization_id is null",
        );
        expect(globais.rows[0].total).toBe(0);
      } finally {
        await client.end();
      }
    } finally {
      await db.destroy();
    }
  });
});
