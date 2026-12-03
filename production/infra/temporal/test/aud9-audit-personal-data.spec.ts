import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { purgeSubjectAuditTrail } from "../src/privacy/retention-sweep.js";

/**
 * AUD9 (03/12/2026, decisão do dono "Sim, corrigir"): o titular fictício do AUD8. Os triggers
 * reais (migration 0139) deixam de gravar `notes`/`account_email`/`username`; e a purga acha as
 * linhas antigas (gravadas pela 0138, com o dado em `old`/`new`) por `user_id`/`person_id`.
 * Depois da purga: contagem 0 do e-mail em todo o `audit_log` da organização.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migrator: Kysely<Database>;
let retention: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
});
afterEach(async () => {
  while (orgs.length > 0) {
    await migrator.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
  }
});
afterAll(async () => {
  await migrator.destroy();
  await retention.destroy();
});

const EMAIL = "titular.aud8@exemplo.invalid";

async function contaEmail(orgId: string, foraDeUsers = false): Promise<number> {
  // `users` tem trigger próprio (0094) e a linha do usuário leva o e-mail dele — a purga a apaga por entity_id.
  const r = await sql<{ n: string }>`
    select count(*)::text as n from audit_log
    where organization_id = ${orgId} and changes::text ilike ${"%" + EMAIL + "%"}
      and (${foraDeUsers ? 1 : 0}::int = 0 or entity_table <> 'users')`.execute(migrator);
  return Number(r.rows[0]!.n);
}

describe("AUD9 — nenhum e-mail do titular sobra no audit_log depois da purga", () => {
  it("triggers gravam [omitido]; a purga apaga o legado por user_id/person_id", async () => {
    const orgId = randomUUID();
    await migrator
      .insertInto("organizations")
      .values({ id: orgId, name: "AUD9 (teste)", slug: `aud9-${orgId.slice(0, 8)}` })
      .execute();
    orgs.push(orgId);
    const userId = randomUUID();
    const personId = randomUUID();
    const companyId = randomUUID();
    await sql`insert into users (id, organization_id, email, name) values (${userId}, ${orgId}, ${EMAIL}, 'Titular AUD8')`.execute(migrator);
    await sql`insert into companies (id, organization_id, name) values (${companyId}, ${orgId}, 'Empresa AUD9')`.execute(migrator);
    await sql`insert into company_products (organization_id, company_id, estimated_price, notes)
              values (${orgId}, ${companyId}, 1, ${"falar com " + EMAIL})`.execute(migrator);
    await sql`insert into integration_calendar_connections (organization_id, user_id, account_email)
              values (${orgId}, ${userId}, ${EMAIL})`.execute(migrator);
    await sql`insert into integration_custom_email_connections
                (organization_id, user_id, imap_host, imap_port, smtp_host, smtp_port, username, password_encrypted)
              values (${orgId}, ${userId}, 'imap.exemplo.invalid', 993, 'smtp.exemplo.invalid', 587, ${EMAIL}, 'x')`.execute(migrator);

    // Trigger novo: o fato (tabela, operação, id) fica; o valor pessoal não entra.
    const omitidos = await sql<{ n: string }>`
      select count(*)::text as n from audit_log
      where organization_id = ${orgId} and (
        changes->'new'->>'notes' = '[omitido]' or changes->'new'->>'account_email' = '[omitido]'
        or changes->'new'->>'username' = '[omitido]')`.execute(migrator);
    expect(Number(omitidos.rows[0]!.n)).toBe(3);
    expect(await contaEmail(orgId, true)).toBe(0);

    // Legado (gravado pela 0138): e-mail em old/new, achável só por user_id/person_id.
    await migrator
      .insertInto("audit_log")
      .values([
        {
          organization_id: orgId,
          action: "insert",
          entity_table: "integration_calendar_connections",
          entity_id: randomUUID(),
          changes: JSON.stringify({ old: null, new: { user_id: userId, account_email: EMAIL } }),
        },
        {
          organization_id: orgId,
          action: "update",
          entity_table: "integration_custom_email_connections",
          entity_id: randomUUID(),
          changes: JSON.stringify({
            old: { user_id: userId, username: EMAIL },
            new: { user_id: userId, username: EMAIL },
          }),
        },
        {
          organization_id: orgId,
          action: "insert",
          entity_table: "opportunity_stakeholders",
          entity_id: randomUUID(),
          changes: JSON.stringify({ old: null, new: { person_id: personId, role: "decisor" } }),
        },
      ])
      .execute();
    expect(await contaEmail(orgId, true)).toBe(2);

    const r = await purgeSubjectAuditTrail({
      retentionDb: retention,
      organizationId: orgId,
      entityIds: [userId, personId],
      localUserIds: [userId],
    });
    expect(r.auditEntriesDeleted).toBeGreaterThanOrEqual(5);
    expect(await contaEmail(orgId)).toBe(0);
    const resto = await sql<{ n: string }>`
      select count(*)::text as n from audit_log
      where organization_id = ${orgId}
        and (changes->'new'->>'user_id' = ${userId} or changes->'new'->>'person_id' = ${personId})`.execute(migrator);
    expect(Number(resto.rows[0]!.n)).toBe(0);
  });
});
