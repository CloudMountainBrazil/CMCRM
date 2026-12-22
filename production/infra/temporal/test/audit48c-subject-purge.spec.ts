import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { purgeSubjectAuditTrail } from "../src/privacy/retention-sweep.js";

/**
 * CRM-AUDIT48c — a migration 0154 passou a copiar linha de tabela com dado pessoal para o `changes`
 * do `audit_log` no formato `{old,new}`, e a de `iam_*` com `entity_id` sintético (UUID v5). A
 * eliminação por titular (`audit_log_subject_purge`, 0149) tem de achar e apagar essas linhas
 * também: `user_sessions` (id da linha != id do titular; o titular está em `new.user_id`) e
 * `iam_handover_parked` (`entity_id` sintético) e `iam_refusal_ledger` (o titular está em `new.local_user_id`/`new.external_id`).
 * As linhas de outro titular ficam. Pela role `cmcrm_retention`, a mesma do worker.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migrator: Kysely<Database>;
let retention: Kysely<Database>;
let orgId: string;

beforeAll(async () => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
  orgId = randomUUID();
  await migrator
    .insertInto("organizations")
    .values({ id: orgId, name: "purga 48c (teste)", slug: `p48c-${orgId.slice(0, 8)}` })
    .execute();
});
afterAll(async () => {
  await migrator.deleteFrom("organizations").where("id", "=", orgId).execute();
  await migrator.destroy();
  await retention.destroy();
});

async function titular(email: string) {
  const userId = randomUUID();
  const externalId = randomUUID();
  const linkId = randomUUID();
  await sql`insert into users (id, organization_id, email, name, role, is_master_email)
            values (${userId}, ${orgId}, ${email}, ${email}, 'org_admin', false)`.execute(migrator);
  await sql`insert into user_sessions (organization_id, user_id, refresh_token_hash, expires_at)
            values (${orgId}, ${userId}, ${"h-" + userId}, now() + interval '1 day')`.execute(
    migrator,
  );
  // iam_handover_parked: sem coluna id, entity_id sintético (UUID v5); o titular só está em new.local_user_id
  await sql`insert into iam_handover_parked (organization_id, local_user_id, item_type, parked_reason)
            values (${orgId}, ${userId}, 'company_owner', 'no_target')`.execute(migrator);
  // iam_refusal_ledger: id aleatório; o titular está em new.local_user_id e new.external_id
  await sql`insert into iam_refusal_ledger (organization_id, local_user_id, external_id, refusal_code, identity_epoch, event_id)
            values (${orgId}, ${userId}, ${externalId}, 'person_suspended', 1, ${"ev-" + linkId})`.execute(
    migrator,
  );
  return { userId, externalId, linkId };
}

/**
 * Ids das linhas de auditoria da tabela que citam o titular, lidos ANTES da purga. Depois dela o id
 * do titular pode ter virado pseudônimo (anonimização AUD11), então contar pelo texto não prova que
 * a LINHA sumiu: o teste segue o `id` da linha.
 */
async function idsDe(userId: string, tabela: string): Promise<string[]> {
  const r = await sql<{ id: string }>`
    select id::text as id from audit_log
     where organization_id = ${orgId} and entity_table = ${tabela}
       and (changes::text like ${"%" + userId + "%"})`.execute(migrator);
  return r.rows.map((x) => x.id);
}

async function existentes(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const r = await sql<{ n: string }>`
    select count(*)::text as n from audit_log where id::text = any(${ids}::text[])`.execute(
    migrator,
  );
  return Number(r.rows[0]?.n);
}

const TABELAS = ["user_sessions", "iam_handover_parked", "iam_refusal_ledger"] as const;

describe("eliminação por titular alcança as tabelas novas da 0154", () => {
  it("oculta o titular nas linhas de user_sessions e de iam_* (UUID v5, external_id) do titular; as do outro ficam", async () => {
    const a = await titular(`a-${randomUUID().slice(0, 6)}@p48c.invalid`);
    const b = await titular(`b-${randomUUID().slice(0, 6)}@p48c.invalid`);
    const idsA: string[] = [];
    const idsB: string[] = [];
    for (const t of TABELAS) {
      const da = await idsDe(a.userId, t);
      const db_ = await idsDe(b.userId, t);
      expect(da.length, `${t}: o gatilho não gravou a linha de A`).toBeGreaterThan(0);
      expect(db_.length, `${t}: o gatilho não gravou a linha de B`).toBeGreaterThan(0);
      idsA.push(...da);
      idsB.push(...db_);
    }

    // exatamente o que user-audit-purger.ts manda: entityIds=[user], localUserIds=[user], externalIds
    await purgeSubjectAuditTrail({
      retentionDb: retention,
      organizationId: orgId,
      entityIds: [a.userId],
      localUserIds: [a.userId],
      externalIds: [a.externalId],
      keepActions: ["cmiam.user.erase"],
    });

    expect(await existentes(idsA), "as linhas do titular ficam").toBe(idsA.length);
    const textos = await sql<{ t: string }>`
      select changes::text as t from audit_log where id::text = any(${idsA}::text[])`.execute(
      migrator,
    );
    for (const { t } of textos.rows) {
      expect(t).not.toContain(a.userId);
      expect(t).not.toContain(a.externalId);
    }
    expect(await existentes(idsB), "linhas de outro titular").toBe(idsB.length);
  });
});
