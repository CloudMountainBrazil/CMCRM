import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { purgeSubjectAuditTrail, recordSubjectPurgeAudit } from "../src/privacy/retention-sweep.js";

/**
 * AUD13 (03/12/2026): (1) cada purga deixa UMA linha `privacy.subject_purge` com as contagens por
 * tabela e sem o id do titular; (2) trigger BEFORE UPDATE do `audit_log`: só `cmcrm_retention`, e só
 * a coluna `changes`; (3) privilégios: `cmcrm_app` segue só com SELECT/INSERT, a retenção sem INSERT.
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
    .values({ id: orgId, name: "AUD13 (teste)", slug: `aud13-${orgId.slice(0, 8)}` })
    .execute();
  orgs.push(orgId);
  return orgId;
}

async function linha(orgId: string, table: string, changes: unknown, entityId = randomUUID()): Promise<string> {
  const r = await sql<{ id: string }>`
    insert into audit_log (organization_id, action, entity_table, entity_id, changes)
    values (${orgId}, 'insert', ${table}, ${entityId}, ${JSON.stringify(changes)}::jsonb) returning id`.execute(migrator);
  return r.rows[0]!.id;
}

describe("AUD13 — purga grava a própria linha de auditoria", () => {
  it("uma linha por purga, contagens por tabela, sem o id do titular", async () => {
    const orgId = await novaOrg();
    const titular = randomUUID();
    const outro = randomUUID();
    await linha(orgId, "opportunities", { old: null, new: { owner_user_id: titular } });
    await linha(orgId, "opportunities", { old: null, new: { owner_user_id: titular } });
    await linha(orgId, "tasks", { old: null, new: { created_by_user_id: titular } });
    await linha(orgId, "today_digest_preferences", { old: null, new: { user_id: titular } });
    await linha(orgId, "opportunities", { old: null, new: { owner_user_id: outro } });

    const r = await purgeSubjectAuditTrail({ retentionDb: retention, organizationId: orgId, entityIds: [titular] });
    expect(r.deletedByTable).toEqual({ today_digest_preferences: 1 });
    expect(r.anonymizedByTable).toEqual({ opportunities: 2, tasks: 1 });
    expect(r.auditEntriesDeleted).toBe(1);
    expect(r.auditEntriesAnonymized).toBe(3);

    await recordSubjectPurgeAudit(app, orgId, r);
    const rows = await sql<{ entity_id: string; changes: Record<string, unknown>; text: string }>`
      select entity_id, changes, changes::text as text from audit_log
      where organization_id = ${orgId} and action = 'privacy.subject_purge'`.execute(migrator);
    expect(rows.rows).toHaveLength(1);
    const row = rows.rows[0]!;
    expect(row.entity_id).toBe(r.purgeId);
    expect(row.changes).toEqual({
      old: null,
      new: {
        purgeId: r.purgeId,
        deleted: { today_digest_preferences: 1 },
        anonymized: { opportunities: 2, tasks: 1 },
        deletedTotal: 1,
        anonymizedTotal: 3,
      },
    });
    expect(row.text).not.toContain(titular);

    // a linha da purga não é varrida por uma purga seguinte do mesmo titular
    const r2 = await purgeSubjectAuditTrail({ retentionDb: retention, organizationId: orgId, entityIds: [titular] });
    expect(r2.auditEntriesDeleted + r2.auditEntriesAnonymized).toBe(0);
    const n = await sql<{ n: string }>`select count(*)::text n from audit_log
      where organization_id = ${orgId} and action = 'privacy.subject_purge'`.execute(migrator);
    expect(n.rows[0]!.n).toBe("1");
  });
});

describe("AUD13 — trigger BEFORE UPDATE do audit_log", () => {
  it("cmcrm_retention alterando só changes passa; outras colunas falham", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "opportunities", { old: null, new: { a: 1 } });
    const upd = (set: ReturnType<typeof sql>) =>
      withTenant(retention, { organizationId: orgId }, (trx) =>
        sql`update audit_log set ${set} where id = ${id}`.execute(trx),
      );

    await expect(upd(sql`changes = '{"old":null,"new":{"a":2}}'::jsonb`)).resolves.toBeDefined();
    const c = await sql<{ changes: unknown }>`select changes from audit_log where id = ${id}`.execute(migrator);
    expect(c.rows[0]!.changes).toEqual({ old: null, new: { a: 2 } });

    // mudar changes E outra coluna na mesma instrução também é recusado
    await expect(upd(sql`changes = '{}'::jsonb, entity_table = 'x'`)).rejects.toThrow(/so pode alterar a coluna changes|permission denied/);
    await expect(upd(sql`entity_table = 'x'`)).rejects.toThrow(/so pode alterar a coluna changes|permission denied/);
    await expect(upd(sql`created_at = now() - interval '1 day'`)).rejects.toThrow(/permission denied|so pode alterar/);
    await expect(upd(sql`actor_user_id = ${randomUUID()}`)).rejects.toThrow(/permission denied|so pode alterar/);
    await expect(upd(sql`action = 'delete'`)).rejects.toThrow(/permission denied|so pode alterar/);
    const intacto = await sql<{ entity_table: string; action: string }>`
      select entity_table, action from audit_log where id = ${id}`.execute(migrator);
    expect(intacto.rows[0]).toEqual({ entity_table: "opportunities", action: "insert" });
  });

  it("a recusa de coluna vem do trigger mesmo se o GRANT for ampliado (cinto e suspensório)", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "opportunities", { old: null, new: {} });
    await sql`grant update (entity_table, created_at, actor_user_id) on audit_log to cmcrm_retention`.execute(migrator);
    try {
      for (const set of [sql`entity_table = 'x'`, sql`created_at = now() - interval '1 day'`, sql`actor_user_id = ${randomUUID()}`]) {
        await expect(
          withTenant(retention, { organizationId: orgId }, (trx) => sql`update audit_log set ${set} where id = ${id}`.execute(trx)),
        ).rejects.toThrow(/so pode alterar a coluna changes/);
      }
    } finally {
      await sql`revoke update (entity_table, created_at, actor_user_id) on audit_log from cmcrm_retention`.execute(migrator);
    }
  });

  it("outro papel falha: cmcrm_app (sem privilégio) e o migrator (dono/superusuário, pelo trigger)", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "opportunities", { old: null, new: {} });
    await expect(
      withTenant(app, { organizationId: orgId }, (trx) =>
        sql`update audit_log set changes = '{}'::jsonb where id = ${id}`.execute(trx),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(sql`update audit_log set changes = '{}'::jsonb where id = ${id}`.execute(migrator)).rejects.toThrow(
      /UPDATE so pela role cmcrm_retention/,
    );
    // app com o GRANT ampliado por engano: sem policy de UPDATE a RLS não deixa tocar a linha
    await sql`grant update on audit_log to cmcrm_app`.execute(migrator);
    try {
      const r = await withTenant(app, { organizationId: orgId }, (trx) =>
        sql`update audit_log set changes = '{"x":1}'::jsonb where id = ${id}`.execute(trx),
      );
      expect(Number(r.numAffectedRows ?? 0)).toBe(0);
    } finally {
      await sql`revoke update on audit_log from cmcrm_app`.execute(migrator);
    }
    const c = await sql<{ changes: unknown }>`select changes from audit_log where id = ${id}`.execute(migrator);
    expect(c.rows[0]!.changes).toEqual({ old: null, new: {} });
  });

  it("apagar usuário (FK SET NULL em actor_user_id) continua funcionando e só tira o id do ator", async () => {
    const orgId = await novaOrg();
    const userId = randomUUID();
    await sql`insert into users (id, organization_id, email, name) values (${userId}, ${orgId}, ${"aud13-" + userId.slice(0, 8) + "@example.invalid"}, 'AUD13')`.execute(migrator);
    const id = randomUUID();
    await sql`insert into audit_log (id, organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (${id}, ${orgId}, ${userId}, 'insert', 'tasks', ${randomUUID()}, '{}'::jsonb)`.execute(migrator);
    await sql`delete from users where id = ${userId}`.execute(migrator);
    const r = await sql<{ actor_user_id: string | null; action: string }>`
      select actor_user_id, action from audit_log where id = ${id}`.execute(migrator);
    expect(r.rows[0]).toEqual({ actor_user_id: null, action: "insert" });
  });
});

describe("AUD13 — privilégios do audit_log", () => {
  it("cmcrm_app só SELECT/INSERT; cmcrm_retention SELECT (sem DELETE direto, CRM-AUDG) e UPDATE só em changes", async () => {
    const priv = async (role: string, p: string) =>
      (
        await sql<{ ok: boolean }>`select has_table_privilege(${role}, 'audit_log', ${p}) as ok`.execute(migrator)
      ).rows[0]!.ok;
    expect([await priv("cmcrm_app", "SELECT"), await priv("cmcrm_app", "INSERT")]).toEqual([true, true]);
    expect([await priv("cmcrm_app", "UPDATE"), await priv("cmcrm_app", "DELETE")]).toEqual([false, false]);
    expect([await priv("cmcrm_retention", "SELECT"), await priv("cmcrm_retention", "DELETE")]).toEqual([true, false]);
    expect([await priv("cmcrm_retention", "INSERT"), await priv("cmcrm_retention", "UPDATE")]).toEqual([false, false]);
    const col = async (c: string) =>
      (
        await sql<{ ok: boolean }>`select has_column_privilege('cmcrm_retention', 'audit_log', ${c}, 'UPDATE') as ok`.execute(migrator)
      ).rows[0]!.ok;
    expect(await col("changes")).toBe(true);
    for (const c of ["actor_user_id", "created_at", "entity_table", "entity_id", "action", "organization_id"]) {
      expect(await col(c)).toBe(false);
    }
  });
});
