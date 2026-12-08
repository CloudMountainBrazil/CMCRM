import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { runRetentionSweep } from "../src/privacy/retention-sweep.js";

/**
 * CRM-AUDG (07/12/2026): trigger BEFORE DELETE e BEFORE TRUNCATE do `audit_log` (migration 0149) e a
 * função `audit_log_retention_purge`, a única porta de apagamento por idade para o dono/migrator.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migrator: Kysely<Database>;
let retention: Kysely<Database>;
let app: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});
afterEach(async () => {
  while (orgs.length > 0) {
    await migrator.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
  }
});
afterAll(async () => {
  await migrator.destroy();
  await retention.destroy();
  await app.destroy();
});

async function novaOrg(): Promise<string> {
  const orgId = randomUUID();
  await migrator
    .insertInto("organizations")
    .values({ id: orgId, name: "AUDG (teste)", slug: `audg-${orgId.slice(0, 8)}` })
    .execute();
  orgs.push(orgId);
  return orgId;
}

async function linha(orgId: string, idade: string): Promise<string> {
  const r = await sql<{ id: string }>`
    insert into audit_log (organization_id, action, entity_table, entity_id, changes, created_at)
    values (${orgId}, 'insert', 'opportunities', ${randomUUID()}, '{"old":null,"new":{"a":1}}'::jsonb,
            now() - ${idade}::interval) returning id`.execute(migrator);
  return r.rows[0]!.id;
}

const existe = async (id: string) =>
  Number(
    (await sql<{ n: string }>`select count(*)::text n from audit_log where id = ${id}`.execute(migrator))
      .rows[0]!.n,
  );

describe("CRM-AUDG — DELETE e TRUNCATE do audit_log", () => {
  it("(a) cmcrm_app não apaga; o dono/migrator também não", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "1 day");
    await expect(
      withTenant(app, { organizationId: orgId }, (trx) =>
        sql`delete from audit_log where id = ${id}`.execute(trx),
      ),
    ).rejects.toThrow();
    await expect(sql`delete from audit_log where id = ${id}`.execute(migrator)).rejects.toThrow(
      /audit_log e imutavel/,
    );
    expect(await existe(id)).toBe(1);
  });

  it("(b) nem a app nem o dono truncam", async () => {
    await expect(sql`truncate audit_log`.execute(app)).rejects.toThrow();
    await expect(sql`truncate audit_log`.execute(migrator)).rejects.toThrow(
      /TRUNCATE nao e permitido/,
    );
  });

  it("(c) a função de retenção apaga só as linhas mais velhas que o limite, só do tenant", async () => {
    const orgId = await novaOrg();
    const outra = await novaOrg();
    const velha = await linha(orgId, "10 days");
    const nova = await linha(orgId, "1 day");
    const velhaOutra = await linha(outra, "10 days");
    const n = await withTenant(retention, { organizationId: orgId }, async (trx) =>
      Number(
        (
          await sql<{
            n: string;
          }>`select audit_log_retention_purge(now() - interval '5 days')::text n`.execute(trx)
        ).rows[0]!.n,
      ),
    );
    expect(n).toBe(1);
    expect(await existe(velha)).toBe(0);
    expect(await existe(nova)).toBe(1);
    expect(await existe(velhaOutra)).toBe(1);
    // GUC zerado ao sair: um DELETE solto do migrator continua barrado
    await expect(sql`delete from audit_log where id = ${nova}`.execute(migrator)).rejects.toThrow();
    // cutoff no futuro é recusado, e a app não tem EXECUTE
    await expect(
      withTenant(retention, { organizationId: orgId }, (trx) =>
        sql`select audit_log_retention_purge(now() + interval '1 day')`.execute(trx),
      ),
    ).rejects.toThrow(/cutoff/);
    await expect(
      withTenant(app, { organizationId: orgId }, (trx) =>
        sql`select audit_log_retention_purge(now() - interval '5 days')`.execute(trx),
      ),
    ).rejects.toThrow();
  });

  it("(d) a varredura de retenção (runRetentionSweep) continua apagando o audit_log por idade", async () => {
    const orgId = await novaOrg();
    const velha = await linha(orgId, "40 days");
    const nova = await linha(orgId, "1 day");
    await sql`insert into data_retention_policies (organization_id, data_type, retention_days, enabled)
      values (${orgId}, 'audit_log', 30, true)`.execute(migrator);
    const r = await runRetentionSweep({
      db: migrator,
      retentionDb: retention,
      storageRoot: "/nonexistent",
      organizationId: orgId,
    });
    expect(r.errors).toEqual([]);
    expect(r.deletedByType["audit_log"]).toBe(1);
    expect(await existe(velha)).toBe(0);
    expect(await existe(nova)).toBe(1);
  });

  it("(f) cmcrm_retention não apaga por DELETE direto (nem do próprio tenant)", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "400 days");
    await expect(
      withTenant(retention, { organizationId: orgId }, (trx) =>
        sql`delete from audit_log where id = ${id}`.execute(trx),
      ),
    ).rejects.toThrow(/permission denied/);
    expect(await existe(id)).toBe(1);
  });

  it("(g) a eliminação LGPD pela função apaga só o titular e só o tenant", async () => {
    const orgId = await novaOrg();
    const outra = await novaOrg();
    const titular = randomUUID();
    const comTitular = async (org: string, entity: string, action = "insert") =>
      (
        await sql<{ id: string }>`
          insert into audit_log (organization_id, action, entity_table, entity_id, changes)
          values (${org}, ${action}, 'opportunities', ${entity}, '{"old":null,"new":{"a":1}}'::jsonb)
          returning id`.execute(migrator)
      ).rows[0]!.id;
    const alvo = await comTitular(orgId, titular);
    const mantida = await comTitular(orgId, titular, "privacy.subject_purge");
    const outroTenantIgual = await comTitular(outra, titular);
    const outroTitular = await comTitular(orgId, randomUUID());
    const apagadas = await withTenant(retention, { organizationId: orgId }, async (trx) =>
      (
        await sql<{
          entity_table: string;
        }>`select audit_log_subject_purge(${[titular]}::uuid[], '{}', '{}', ${[titular]}::text[], '{}', ${["privacy.subject_purge"]}::text[]) as entity_table`.execute(
          trx,
        )
      ).rows,
    );
    expect(apagadas).toHaveLength(1);
    expect(await existe(alvo)).toBe(0);
    expect(await existe(mantida)).toBe(1);
    expect(await existe(outroTitular)).toBe(1);
    expect(await existe(outroTenantIgual)).toBe(1);
    // sem titular nenhum a função recusa (não é um "apague tudo")
    await expect(
      withTenant(retention, { organizationId: orgId }, (trx) =>
        sql`select audit_log_subject_purge('{}', '{}', '{}', '{}', '{}', '{}')`.execute(trx),
      ),
    ).rejects.toThrow(/sem titular/);
  });

  it("(h) nenhuma role de aplicação tem DELETE no audit_log", async () => {
    for (const role of ["cmcrm_app", "cmcrm_retention", "cmcrm_bootstrap", "cmcrm_iam_admin"]) {
      const r = await sql<{ ok: boolean }>`
        select has_table_privilege(${role}, 'audit_log', 'DELETE') as ok`.execute(migrator);
      expect([role, r.rows[0]!.ok]).toEqual([role, false]);
    }
  });

  it("(i) SET LOCAL do GUC não abre a porta: nem para cmcrm_app, nem com GRANT DELETE por engano", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "1 day");
    const tentar = () =>
      withTenant(app, { organizationId: orgId }, async (trx) => {
        await sql`set local cmcrm.audit_retention = 'on'`.execute(trx);
        await sql`delete from audit_log where id = ${id}`.execute(trx);
      });
    await expect(tentar()).rejects.toThrow(/permission denied/);
    // GRANT + policy de DELETE temporários (só neste teste): quem barra então é o gatilho
    await sql`grant delete on audit_log to cmcrm_app`.execute(migrator);
    await sql`create policy audg_tmp_delete on audit_log for delete to cmcrm_app using (true)`.execute(
      migrator,
    );
    try {
      await expect(tentar()).rejects.toThrow(/audit_log e imutavel/);
    } finally {
      await sql`drop policy audg_tmp_delete on audit_log`.execute(migrator);
      await sql`revoke delete on audit_log from cmcrm_app`.execute(migrator);
    }
    expect(await existe(id)).toBe(1);
  });

  it("(e) UPDATE continua recusado", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "1 day");
    await expect(
      sql`update audit_log set action = 'x' where id = ${id}`.execute(migrator),
    ).rejects.toThrow(/imutavel|cmcrm_retention/);
    await expect(
      withTenant(app, { organizationId: orgId }, (trx) =>
        sql`update audit_log set action = 'x' where id = ${id}`.execute(trx),
      ),
    ).rejects.toThrow();
  });
});
