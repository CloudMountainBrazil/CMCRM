import path from "node:path";
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";
import { config } from "dotenv";
import { sql } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, createPool } from "../src/db.js";

/** LOTE19 (REV18 B2/B3): a migração de dados da 0303 e a volta dela. */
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
const orgs: string[] = [];

afterAll(async () => {
  await migrator.migrateToLatest();
  for (const id of orgs) await db.deleteFrom("organizations").where("id", "=", id).execute();
  await db.destroy();
});

const ir = async (alvo?: string) => {
  const r = alvo ? await migrator.migrateTo(alvo) : await migrator.migrateToLatest();
  expect(r.error).toBeUndefined();
};
const um = async <T>(consulta: ReturnType<typeof sql<T>>) =>
  (await consulta.execute(db)).rows[0] as T;

async function cenario() {
  const slug = "l19-" + Date.now();
  const org = (
    await um(sql<{ id: string }>`insert into organizations (name, slug)
      values ('L19', ${slug}) returning id`)
  ).id;
  orgs.push(org);
  const email = "v@" + org + ".invalid";
  const usuario = (
    await um(sql<{ id: string }>`insert into users (organization_id, email, name, role)
      values (${org}, ${email}, 'V', 'org_admin') returning id`)
  ).id;
  const funil = (
    await um(sql<{ id: string }>`insert into pipelines (organization_id, name)
      values (${org}, 'F') returning id`)
  ).id;
  const etapa = (
    await um(sql<{
      id: string;
    }>`insert into stages (organization_id, pipeline_id, key, name, stage_order)
      values (${org}, ${funil}, 'e', 'E', 1) returning id`)
  ).id;
  const empresa = (
    await um(sql<{ id: string }>`insert into companies (organization_id, name)
      values (${org}, 'C') returning id`)
  ).id;
  const oportunidade = (
    await um(sql<{ id: string }>`insert into opportunities
      (organization_id, company_id, pipeline_id, stage_id, name)
      values (${org}, ${empresa}, ${funil}, ${etapa}, 'O') returning id`)
  ).id;
  let n = 0;
  const demanda = async (status: string) => {
    n += 1;
    return (
      await um(sql<{ id: string }>`insert into presales_demands
        (organization_id, opportunity_id, demand_ref, sequence, idempotency_key, envelope, sheet,
         delivery_status, sent_at, sent_by_user_id)
        values (${org}, ${oportunidade}, ${`L19-${org}-${n}`}, ${n}, ${`k-${org}-${n}`}, '{}', '{}',
          ${status}, now(), ${usuario}) returning id`)
    ).id;
  };
  return { org, demanda };
}

const fila = async (org: string) =>
  (
    await sql<{
      kind: string;
      ref: string;
      feito: boolean;
      parado: boolean;
      outcome: string | null;
    }>`
      select kind, ref_id as ref, done_at is not null as feito, stopped_at is not null as parado,
             outcome
        from presales_update_sends where organization_id = ${org} order by ordem`.execute(db)
  ).rows;

describe("LOTE19: migração 0303 com dado", () => {
  it("entra na fila o que não chegou; o que chegou não volta; o que falhou entra parado", async () => {
    await ir();
    await ir("0302_envios_ao_cmpcp_sem_perda");
    const { org, demanda } = await cenario();
    const entregue = await demanda("entregue");
    const pendente = await demanda("pendente");
    const falhou = await demanda("falhou");
    const anterior = (nome: string, sent: boolean, refused: boolean) =>
      um(sql<{ id: string }>`insert into presales_update_sends
        (organization_id, demand_id, idempotency_key, body, sent_at, refused)
        values (${org}, ${entregue}, ${nome + org}, '{}',
          ${sent ? new Date() : null}, ${refused}) returning id`);
    const chegou = (await anterior("chegou", true, false)).id;
    const espera = (await anterior("espera", false, false)).id;
    const recusada = (await anterior("recusada", false, true)).id;

    await ir();

    const linhas = await fila(org);
    const de = (ref: string) => linhas.find((l) => l.ref === ref);
    expect(de(chegou)).toMatchObject({ feito: true, parado: false, outcome: "enviado" });
    expect(de(espera)).toMatchObject({ feito: false, parado: false });
    expect(de(recusada)).toMatchObject({ feito: false, parado: true });
    expect(de(entregue)).toBeUndefined();
    expect(de(pendente)).toMatchObject({ kind: "demanda", feito: false, parado: false });
    expect(de(falhou)).toMatchObject({ kind: "demanda", feito: false, parado: true });
    expect(linhas).toHaveLength(5);
    await db.deleteFrom("organizations").where("id", "=", org).execute();
  }, 120_000);

  it("a volta recusa com item aberto e aceita com a fila concluída, inclusive sem demanda", async () => {
    await ir();
    const { org } = await cenario();
    await sql`insert into presales_update_sends
      (organization_id, kind, ref_id, grupo, idempotency_key, sent_at, refused)
      values (${org}, 'verticais', ${org}, 'verticais', ${"v-" + org}, now(), true)`.execute(db);
    const recusa = await migrator.migrateTo("0302_envios_ao_cmpcp_sem_perda");
    expect(String(recusa.error)).toMatch(/envios ao CMPCP na fila/);

    await sql`update presales_update_sends set done_at = now() where organization_id = ${org}`.execute(
      db,
    );
    await ir("0302_envios_ao_cmpcp_sem_perda");
    expect(
      await um(sql`select is_nullable from information_schema.columns
        where table_name = 'presales_update_sends' and column_name = 'demand_id'`),
    ).toEqual({ is_nullable: "YES" });

    // Subir de novo não ressuscita o que estava concluído.
    await ir();
    expect(await fila(org)).toMatchObject([{ feito: true, parado: false }]);
  }, 120_000);
});
