import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { purgeSubjectAuditTrail } from "../src/privacy/retention-sweep.js";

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

async function linha(
  orgId: string,
  table: string,
  changes: unknown,
  entityId = randomUUID(),
): Promise<string> {
  const r = await sql<{ id: string }>`
    insert into audit_log (organization_id, action, entity_table, entity_id, changes)
    values (${orgId}, 'insert', ${table}, ${entityId}, ${JSON.stringify(changes)}::jsonb) returning id`.execute(
    migrator,
  );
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

    const r = await purgeSubjectAuditTrail({
      retentionDb: retention,
      organizationId: orgId,
      entityIds: [titular],
      localUserIds: [titular],
    });
    const contagens = { opportunities: 2, tasks: 1, today_digest_preferences: 1 };
    expect(r.anonymizedByTable).toEqual(contagens);
    expect(r.auditEntriesDeleted).toBe(0);
    expect(r.auditEntriesAnonymized).toBe(4);
    const rows = await sql<{ entity_id: string; changes: Record<string, unknown>; text: string }>`
      select entity_id, changes, changes::text as text from audit_log
      where organization_id = ${orgId} and action = 'privacy.subject_purge'`.execute(migrator);
    expect(rows.rows).toHaveLength(1);
    const row = rows.rows[0]!;
    expect(row.changes).toEqual({
      old: null,
      new: { purgeId: row.entity_id, anonymized: contagens, deletedTotal: 0, anonymizedTotal: 4 },
    });
    expect(row.text).not.toContain(titular);

    // a linha da purga não é varrida por uma purga seguinte do mesmo titular
    const r2 = await purgeSubjectAuditTrail({
      retentionDb: retention,
      organizationId: orgId,
      entityIds: [titular],
      localUserIds: [titular],
    });
    expect(r2.auditEntriesDeleted + r2.auditEntriesAnonymized).toBe(0);
    const n = await sql<{ n: string }>`select count(*)::text n from audit_log
      where organization_id = ${orgId} and action = 'privacy.subject_purge'`.execute(migrator);
    expect(n.rows[0]!.n).toBe("1");
  });
});

describe("AUD13 — trigger BEFORE UPDATE do audit_log", () => {
  it("ninguém altera linha direto: nem a retenção, nem a app, nem o dono", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "opportunities", { old: null, new: { a: 1 } });
    for (const db of [retention, app, migrator]) {
      await expect(
        withTenant(db, { organizationId: orgId }, (trx) =>
          sql`update audit_log set changes = '{}'::jsonb where id = ${id}`.execute(trx),
        ),
      ).rejects.toThrow(/permission denied|audit_log e imutavel/);
    }
    const c = await sql<{
      changes: unknown;
    }>`select changes from audit_log where id = ${id}`.execute(migrator);
    expect(c.rows[0]!.changes).toEqual({ old: null, new: { a: 1 } });
  });

  it("ligar o GUC à mão não abre a porta, nem com o GRANT ampliado por engano", async () => {
    const orgId = await novaOrg();
    const id = await linha(orgId, "opportunities", { old: null, new: {} });
    await sql`grant update on audit_log to cmcrm_retention`.execute(migrator);
    await sql`create policy aud13_tmp on audit_log for update to cmcrm_retention using (true)`.execute(
      migrator,
    );
    try {
      await expect(
        withTenant(retention, { organizationId: orgId }, async (trx) => {
          await sql`set local cmcrm.audit_mask = 'on'`.execute(trx);
          await sql`update audit_log set changes = '{"x":1}'::jsonb where id = ${id}`.execute(trx);
        }),
      ).rejects.toThrow(/audit_log e imutavel/);
    } finally {
      await sql`drop policy aud13_tmp on audit_log`.execute(migrator);
      await sql`revoke update on audit_log from cmcrm_retention`.execute(migrator);
    }
  });

  it("apagar usuário não tira o autor da trilha (sem FK, 0165)", async () => {
    const orgId = await novaOrg();
    const userId = randomUUID();
    await sql`insert into users (id, organization_id, email, name) values (${userId}, ${orgId}, ${"aud13-" + userId.slice(0, 8) + "@example.invalid"}, 'AUD13')`.execute(
      migrator,
    );
    const id = randomUUID();
    await sql`insert into audit_log (id, organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (${id}, ${orgId}, ${userId}, 'insert', 'tasks', ${randomUUID()}, '{}'::jsonb)`.execute(
      migrator,
    );
    await sql`delete from users where id = ${userId}`.execute(migrator);
    const r = await sql<{ actor_user_id: string | null; action: string }>`
      select actor_user_id, action from audit_log where id = ${id}`.execute(migrator);
    expect(r.rows[0]).toEqual({ actor_user_id: userId, action: "insert" });
  });
});

describe("AUD13 — privilégios do audit_log", () => {
  it("cmcrm_app só SELECT/INSERT; cmcrm_retention só SELECT", async () => {
    const priv = async (role: string, p: string) =>
      (
        await sql<{
          ok: boolean;
        }>`select has_table_privilege(${role}, 'audit_log', ${p}) as ok`.execute(migrator)
      ).rows[0]!.ok;
    expect([await priv("cmcrm_app", "SELECT"), await priv("cmcrm_app", "INSERT")]).toEqual([
      true,
      true,
    ]);
    expect([await priv("cmcrm_app", "UPDATE"), await priv("cmcrm_app", "DELETE")]).toEqual([
      false,
      false,
    ]);
    expect([
      await priv("cmcrm_retention", "SELECT"),
      await priv("cmcrm_retention", "DELETE"),
    ]).toEqual([true, false]);
    expect([
      await priv("cmcrm_retention", "INSERT"),
      await priv("cmcrm_retention", "UPDATE"),
    ]).toEqual([false, false]);
    const col = await sql<{ ok: boolean }>`
      select has_any_column_privilege('cmcrm_retention', 'audit_log', 'UPDATE') as ok`.execute(
      migrator,
    );
    expect(col.rows[0]!.ok).toBe(false);
  });
});
