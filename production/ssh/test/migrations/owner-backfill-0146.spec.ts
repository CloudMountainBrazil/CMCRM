import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql, type Transaction } from "kysely";
import { Client } from "pg";
import { createDb, createPool, type Database } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { backfillOwners } from "../../../../packages/db/migrations/0146_owner_backfill_sem_dono.js";
import { resolveOwnerRowCondition } from "../../src/modules/permissions/row-scope.js";

/**
 * Migration 0146 (CRM-B3): registros antigos SEM dono vão ao CRIADOR (ativo na organização) e,
 * senão, ao administrador (o `org_admin` ativo mais antigo). O estado "antes" tem dados: duas
 * organizações, uma sem administrador ativo. Prova destino por destino, idempotência, relatório,
 * auditoria, que o Executivo criador passa a ver o seu pelo predicado REAL do CRM-B e o `down()`.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_migrations_owner_backfill";
const BEFORE = "0145_rate_limit_counters";
const THIS = "0146_owner_backfill_sem_dono";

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

describe("migration 0146: atribuir ao criador os registros sem dono", () => {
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

  it("cada registro vai ao destino certo, rerodar não muda nada, relatório bate e down reverte", async () => {
    const pool = createPool(targetUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const client = new Client({ connectionString: targetUrl() });
    try {
      expect((await migrator.migrateTo(BEFORE)).error).toBeUndefined();
      await client.connect();

      const q = async (text: string, params: unknown[] = []) =>
        (await client.query(text, params)).rows;
      const one = async (text: string, params: unknown[] = []) => (await q(text, params))[0];
      const actor = (id: string | null) =>
        client.query("select set_config('app.current_actor_user_id', $1, false)", [id ?? ""]);

      // ---- organização A: dois admins (o mais antigo vence), exec ativo, exec inativo
      const orgA = (
        await one("insert into organizations (name, slug) values ('A','a') returning id")
      ).id;
      const user = async (org: string, email: string, role: string, status: string, at: string) =>
        (
          await one(
            "insert into users (organization_id, email, name, role, status, created_at) values ($1,$2,$2,$3,$4,$5) returning id",
            [org, email, role, status, at],
          )
        ).id as string;
      const adminNovo = await user(orgA, "adm-novo@a.test", "org_admin", "ativo", "2026-03-01");
      const adminAntigo = await user(orgA, "adm-antigo@a.test", "org_admin", "ativo", "2026-01-01");
      await user(orgA, "adm-inativo@a.test", "org_admin", "inativo", "2025-01-01");
      const execAtivo = await user(orgA, "exec@a.test", "member", "ativo", "2026-02-01");
      const execInativo = await user(orgA, "ex-exec@a.test", "member", "inativo", "2026-02-01");

      const company = async (org: string, name: string, by: string | null, owner?: string) => {
        await actor(by);
        return (
          await one(
            "insert into companies (organization_id, name, owner_user_id) values ($1,$2,$3) returning id",
            [org, name, owner ?? null],
          )
        ).id as string;
      };
      const cCriador = await company(orgA, "c-criador", execAtivo);
      const cInativo = await company(orgA, "c-criador-inativo", execInativo);
      const cSemCriador = await company(orgA, "c-sem-criador", null);
      const cJaTemDono = await company(orgA, "c-ja-tem-dono", execAtivo, adminNovo);

      await actor(execAtivo);
      const pessoa = (
        await one("insert into people (organization_id, name) values ($1,'p') returning id", [orgA])
      ).id as string;
      await actor(null);
      const lead = (
        await one(
          "insert into leads (organization_id, contact_name) values ($1,'l') returning id",
          [orgA],
        )
      ).id as string;
      const group = (
        await one(
          "insert into economic_groups (organization_id, name) values ($1,'g') returning id",
          [orgA],
        )
      ).id as string;
      const pipeline = (
        await one("insert into pipelines (organization_id, name) values ($1,'pl') returning id", [
          orgA,
        ])
      ).id as string;
      const stage = (
        await one(
          "insert into stages (organization_id, pipeline_id, key, name, stage_order) values ($1,$2,'k','k',1) returning id",
          [orgA, pipeline],
        )
      ).id as string;
      await actor(execAtivo);
      const opp = (
        await one(
          "insert into opportunities (organization_id, company_id, pipeline_id, stage_id, name) values ($1,$2,$3,$4,'o') returning id",
          [orgA, cCriador, pipeline, stage],
        )
      ).id as string;
      await actor(null);
      // tarefas/comunicações/propostas: autoria pela coluna da própria tabela
      const tarefaAutor = (
        await one(
          "insert into tasks (organization_id, title, created_by_user_id) values ($1,'t1',$2) returning id",
          [orgA, execAtivo],
        )
      ).id as string;
      const tarefaSem = (
        await one("insert into tasks (organization_id, title) values ($1,'t2') returning id", [
          orgA,
        ])
      ).id as string;
      const comunicacao = (
        await one(
          "insert into communications (organization_id, created_by_user_id) values ($1,$2) returning id",
          [orgA, execInativo],
        )
      ).id as string;
      const proposta = (
        await one(
          "insert into proposals (organization_id, opportunity_id, created_by_user_id) values ($1,$2,$3) returning id",
          [orgA, opp, execAtivo],
        )
      ).id as string;

      // ---- organização B: SEM administrador ativo
      const orgB = (
        await one("insert into organizations (name, slug) values ('B','b') returning id")
      ).id;
      const execB = await user(orgB, "exec@b.test", "member", "ativo", "2026-02-01");
      await user(orgB, "adm-inativo@b.test", "org_admin", "inativo", "2026-01-01");
      const cB1 = await company(orgB, "b-criador", execB);
      const cB2 = await company(orgB, "b-sem-destino", null);

      const donos = async () => {
        const rows = await q(
          `select 'companies' t, id, owner_user_id o from companies union all
           select 'people', id, owner_user_id from people union all
           select 'leads', id, owner_user_id from leads union all
           select 'opportunities', id, owner_user_id from opportunities union all
           select 'economic_groups', id, responsible_user_id from economic_groups union all
           select 'proposals', id, responsible_user_id from proposals union all
           select 'tasks', id, assignee_user_id from tasks union all
           select 'communications', id, assignee_user_id from communications`,
        );
        return new Map(rows.map((r) => [`${r.t}:${r.id}`, r.o as string | null]));
      };
      const antes = await donos();
      const updatedAntes = new Map(
        (await q("select id, updated_at from companies")).map((r) => [r.id, r.updated_at]),
      );

      // ---- aplica a migration
      expect((await migrator.migrateTo(THIS)).error).toBeUndefined();

      const depois = await donos();
      expect(depois.get(`companies:${cCriador}`)).toBe(execAtivo); // criador ativo
      expect(depois.get(`companies:${cInativo}`)).toBe(adminAntigo); // criador inativo -> admin mais antigo
      expect(depois.get(`companies:${cSemCriador}`)).toBe(adminAntigo); // sem criador -> admin
      expect(depois.get(`companies:${cJaTemDono}`)).toBe(adminNovo); // já tinha dono: intocado
      expect(depois.get(`people:${pessoa}`)).toBe(execAtivo);
      expect(depois.get(`leads:${lead}`)).toBe(adminAntigo);
      expect(depois.get(`economic_groups:${group}`)).toBe(adminAntigo);
      expect(depois.get(`opportunities:${opp}`)).toBe(execAtivo);
      expect(depois.get(`tasks:${tarefaAutor}`)).toBe(execAtivo);
      expect(depois.get(`tasks:${tarefaSem}`)).toBe(adminAntigo);
      expect(depois.get(`communications:${comunicacao}`)).toBe(adminAntigo); // autor inativo
      expect(depois.get(`proposals:${proposta}`)).toBe(execAtivo);
      expect(depois.get(`companies:${cB1}`)).toBe(execB); // org B: criador ativo vale sem admin
      expect(depois.get(`companies:${cB2}`)).toBeNull(); // org B: sem criador e sem admin ativo

      // só linha nula mudou; updated_at não foi mexido
      for (const [k, v] of antes) if (v !== null) expect(depois.get(k)).toBe(v);
      for (const r of await q("select id, updated_at from companies"))
        expect(r.updated_at).toEqual(updatedAntes.get(r.id));

      // ---- relatório: bate com as contagens esperadas
      const rel = await q(
        `select organization_id o, entity_table t, destination d, count(*)::int n
           from owner_backfill_log group by 1,2,3 order by 1,2,3`,
      );
      const get = (o: string, t: string, d: string) =>
        rel.find((r) => r.o === o && r.t === t && r.d === d)?.n ?? 0;
      expect(get(orgA, "companies", "criador")).toBe(1);
      expect(get(orgA, "companies", "admin")).toBe(2);
      expect(get(orgA, "people", "criador")).toBe(1);
      expect(get(orgA, "leads", "admin")).toBe(1);
      expect(get(orgA, "economic_groups", "admin")).toBe(1);
      expect(get(orgA, "opportunities", "criador")).toBe(1);
      expect(get(orgA, "tasks", "criador")).toBe(1);
      expect(get(orgA, "tasks", "admin")).toBe(1);
      expect(get(orgA, "communications", "admin")).toBe(1);
      expect(get(orgA, "proposals", "criador")).toBe(1);
      expect(get(orgB, "companies", "criador")).toBe(1);
      expect(rel.reduce((s, r) => s + r.n, 0)).toBe(12); // total de registros alterados
      const log = await q("select * from owner_backfill_log");
      expect(log).toHaveLength(12);
      expect(Object.keys(log[0]).sort()).toEqual(
        [
          "created_at",
          "destination",
          "entity_id",
          "entity_table",
          "id",
          "migration",
          "new_owner_user_id",
          "organization_id",
          "owner_column",
        ].sort(),
      ); // ids e destino, nada pessoal

      // ---- trilha de auditoria: uma linha por organização que mudou
      const trilha = await q(
        "select organization_id o, changes from audit_log where action = 'owner_backfill'",
      );
      expect(trilha).toHaveLength(2);
      const trA = trilha.find((r) => r.o === orgA)!.changes;
      expect(trA.counts.companies).toEqual({ criador: 1, admin: 2, sem_destino: 0 });
      const trB = trilha.find((r) => r.o === orgB)!.changes;
      expect(trB.counts.companies).toEqual({ criador: 1, admin: 0, sem_destino: 1 });

      // ---- segunda execução: zero mudanças, nenhuma linha nova no log nem na trilha
      const auditoriaAntes = (await one("select count(*)::int n from audit_log")).n;
      await db.transaction().execute(async (trx) => {
        await backfillOwners(trx);
      });
      expect(await donos()).toEqual(depois);
      expect((await one("select count(*)::int n from owner_backfill_log")).n).toBe(12);
      expect((await one("select count(*)::int n from audit_log")).n).toBe(auditoriaAntes);

      // ---- o Executivo criador passa a ver o seu, pelo predicado real do CRM-B
      const perfil = (
        await one(
          "insert into permission_profiles (organization_id, slug, name, capabilities, is_system) values ($1,'executivo-comercial','Executivo','[]'::jsonb,true) returning id",
          [orgA],
        )
      ).id;
      await client.query("update users set permission_profile_id = $1 where id = $2", [
        perfil,
        execAtivo,
      ]);
      const vistas = await db.transaction().execute(async (trx) => {
        const cond = await resolveOwnerRowCondition(
          trx as unknown as Transaction<Database>,
          "exec@a.test",
          "companies",
        );
        expect(cond).not.toBeNull();
        const r = await sql<{ id: string }>`select id from companies where ${cond!}`.execute(trx);
        return r.rows.map((x) => x.id);
      });
      expect(vistas).toContain(cCriador);
      expect(vistas).not.toContain(cSemCriador); // o do admin não vaza para o executivo

      // ---- down: devolve a NULL só o que a migration atribuiu
      await client.query("update companies set owner_user_id = $1 where id = $2", [
        execAtivo,
        cSemCriador,
      ]); // reatribuído por pessoa
      expect((await migrator.migrateTo(BEFORE)).error).toBeUndefined();
      const revertido = await donos();
      expect(revertido.get(`companies:${cCriador}`)).toBeNull();
      expect(revertido.get(`companies:${cInativo}`)).toBeNull();
      expect(revertido.get(`companies:${cSemCriador}`)).toBe(execAtivo); // ação humana preservada
      expect(revertido.get(`companies:${cJaTemDono}`)).toBe(adminNovo);
      expect(revertido.get(`tasks:${tarefaSem}`)).toBeNull();
      expect(
        await q("select 1 from information_schema.tables where table_name = 'owner_backfill_log'"),
      ).toHaveLength(0);
    } finally {
      await client.end().catch(() => undefined);
      await db.destroy();
    }
  });
});
