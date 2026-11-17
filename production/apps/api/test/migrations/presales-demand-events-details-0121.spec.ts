import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Obra 2 / 1A, migration 0121: `presales_demand_events.details jsonb` NULO. Sobe até a 0120 com um
 * evento já gravado, aplica a 0121 (a linha antiga fica com `details` nulo e intacta), grava um
 * `details` novo, e desce: a coluna some e o resto da linha continua.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_migrations_events_details";
const BEFORE = "0120_companies_owner_capabilities_and_queue_index";
const AT = "0121_presales_demand_events_details";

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

describe("migration 0121: presales_demand_events.details", () => {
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

  it("up adiciona a coluna jsonb nula sem tocar nas linhas existentes; down a remove; up de novo é idempotente", async () => {
    const pool = createPool(targetUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const client = new Client({ connectionString: targetUrl() });
    const colunaDetails = async () =>
      (
        await client.query(
          `select data_type, is_nullable, column_default from information_schema.columns
            where table_name = 'presales_demand_events' and column_name = 'details'`,
        )
      ).rows as { data_type: string; is_nullable: string; column_default: string | null }[];
    try {
      const antes = await migrator.migrateTo(BEFORE);
      expect(antes.error).toBeUndefined();
      await client.connect();
      expect(await colunaDetails()).toHaveLength(0);

      // Um evento já gravado, antes da coluna existir.
      const org = (
        await client.query("insert into organizations (name, slug) values ('o','o') returning id")
      ).rows[0].id as string;
      const pipeline = (
        await client.query(
          "insert into pipelines (organization_id, name, is_default) values ($1,'p',true) returning id",
          [org],
        )
      ).rows[0].id as string;
      const stage = (
        await client.query(
          "insert into stages (organization_id, pipeline_id, key, name, stage_order, type) values ($1,$2,'k','s',1,'aberta') returning id",
          [org, pipeline],
        )
      ).rows[0].id as string;
      const company = (
        await client.query(
          "insert into companies (organization_id, name) values ($1,'c') returning id",
          [org],
        )
      ).rows[0].id as string;
      const opp = (
        await client.query(
          "insert into opportunities (organization_id, name, company_id, pipeline_id, stage_id, value) values ($1,'op',$2,$3,$4,'1') returning id",
          [org, company, pipeline, stage],
        )
      ).rows[0].id as string;
      const demanda = (
        await client.query(
          `insert into presales_demands (organization_id, opportunity_id, company_id, demand_ref, sequence, idempotency_key, sent_at, envelope, sheet)
           values ($1,$2,$3,'ref-0121',1,'idem-0121', now(), '{}'::jsonb, '{}'::jsonb) returning id`,
          [org, opp, company],
        )
      ).rows[0].id as string;
      await client.query(
        `insert into presales_demand_events (organization_id, demand_id, event, occurred_at, idempotency_key)
         values ($1,$2,'assigned', now(), 'idem-evento-antigo')`,
        [org, demanda],
      );

      const aplicada = await migrator.migrateTo(AT);
      expect(aplicada.error).toBeUndefined();
      expect(await colunaDetails()).toEqual([
        { data_type: "jsonb", is_nullable: "YES", column_default: null },
      ]);
      const antiga = (await client.query("select event, details from presales_demand_events")).rows;
      expect(antiga).toEqual([{ event: "assigned", details: null }]);

      await client.query(
        `insert into presales_demand_events (organization_id, demand_id, event, occurred_at, idempotency_key, details)
         values ($1,$2,'documents_added', now(), 'idem-evento-novo', '{"documents_count": 3}'::jsonb)`,
        [org, demanda],
      );
      const nova = (
        await client.query(
          "select details from presales_demand_events where event = 'documents_added'",
        )
      ).rows;
      expect(nova).toEqual([{ details: { documents_count: 3 } }]);

      const desfeita = await migrator.migrateTo(BEFORE);
      expect(desfeita.error).toBeUndefined();
      expect(await colunaDetails()).toHaveLength(0);
      const restante = (
        await client.query("select event from presales_demand_events order by event")
      ).rows;
      expect(restante).toEqual([{ event: "assigned" }, { event: "documents_added" }]);

      const reaplicada = await migrator.migrateTo(AT);
      expect(reaplicada.error).toBeUndefined();
      expect(await colunaDetails()).toHaveLength(1);
      // a coluna nasce nula de novo: o down descartou o que ela guardava
      const zerada = (
        await client.query(
          "select count(*)::int as n from presales_demand_events where details is not null",
        )
      ).rows[0].n;
      expect(zerada).toBe(0);
    } finally {
      await client.end().catch(() => undefined);
      await db.destroy();
    }
  });
});
