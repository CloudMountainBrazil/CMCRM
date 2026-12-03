import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { purgeSubjectAuditTrail } from "../src/privacy/retention-sweep.js";

/**
 * F4 do CMIaM, SEC-2 achado 5 — a eliminação (R19) apaga a trilha do titular por `entity_id`, MAS
 * as auditorias de R02 a R07 têm `entity_id = account_link_id` e levam `local_user_id`/`external_id`
 * em `changes`. A purga passa a casar também por esses campos. A auditoria do próprio R19
 * (`keepActions`) fica: é o que PROVA a eliminação e carrega só ids. Postgres de teste real, pela
 * role `cmcrm_retention` (a mesma do worker).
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

async function novaOrg(): Promise<string> {
  const orgId = randomUUID();
  await migrator
    .insertInto("organizations")
    .values({ id: orgId, name: "purga de titular (teste SEC-2)", slug: `pur-${orgId.slice(0, 8)}` })
    .execute();
  orgs.push(orgId);
  return orgId;
}

const linha = (
  orgId: string,
  action: string,
  entityId: string,
  changes: Record<string, unknown>,
) =>
  migrator
    .insertInto("audit_log")
    .values({
      organization_id: orgId,
      action,
      entity_table: "iam_account_link",
      entity_id: entityId,
      changes: JSON.stringify(changes),
    })
    .returning("id")
    .executeTakeFirstOrThrow();

describe("purgeSubjectAuditTrail (SEC-2 achado 5)", () => {
  it("apaga por entity_id, por changes.local_user_id e por changes.external_id; mantém a ação listada e as de outras contas", async () => {
    const orgId = await novaOrg();
    const userId = randomUUID();
    const linkId = randomUUID();
    const external = randomUUID();
    const outroUser = randomUUID();

    const porEntidade = await linha(orgId, "users.update", userId, { name: "Fulano" });
    const r05 = await linha(orgId, "cmiam.user.admin", linkId, {
      result: "updated",
      local_user_id: userId,
    });
    const r02 = await linha(orgId, "cmiam.user.activate", randomUUID(), {
      external_id: external,
    });
    const semIds = await linha(orgId, "iam_account_link.delete", linkId, {});
    const r19 = await linha(orgId, "cmiam.user.erase", linkId, {
      outcome: "erased",
      local_user_id: userId,
      external_id: external,
    });
    const alheia = await linha(orgId, "cmiam.user.admin", randomUUID(), {
      local_user_id: outroUser,
    });

    const r = await purgeSubjectAuditTrail({
      retentionDb: retention,
      organizationId: orgId,
      entityIds: [userId, linkId],
      localUserIds: [userId],
      externalIds: [external],
      keepActions: ["cmiam.user.erase"],
    });
    expect(r.auditEntriesDeleted).toBe(4);

    const restam = (
      await migrator
        .selectFrom("audit_log")
        .select("id")
        .where("organization_id", "=", orgId)
        // AUD5 (migration 0138): criar a organização grava a própria auditoria (`organizations`,
        // `entity_id` = id da org). Não é dado do titular e a purga não a toca — fora da contagem.
        .where("entity_table", "<>", "organizations")
        .execute()
    ).map((x) => x.id);
    expect(restam.sort()).toEqual([r19.id, alheia.id].sort());
    for (const apagada of [porEntidade, r05, r02, semIds]) {
      expect(restam).not.toContain(apagada.id);
    }
  });

  it("sem os campos novos o comportamento antigo vale: só entity_id", async () => {
    const orgId = await novaOrg();
    const userId = randomUUID();
    const porEntidade = await linha(orgId, "users.update", userId, {});
    const porChanges = await linha(orgId, "cmiam.user.admin", randomUUID(), {
      local_user_id: userId,
    });
    const r = await purgeSubjectAuditTrail({
      retentionDb: retention,
      organizationId: orgId,
      entityIds: [userId],
    });
    expect(r.auditEntriesDeleted).toBe(1);
    const restam = await migrator
      .selectFrom("audit_log")
      .select("id")
      .where("id", "in", [porEntidade.id, porChanges.id])
      .execute();
    expect(restam.map((x) => x.id)).toEqual([porChanges.id]);
  });
});
