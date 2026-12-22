import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { purgeSubjectAuditTrail } from "../src/privacy/retention-sweep.js";

/**
 * AUD11 (03/12/2026): a purga do titular APAGA a trilha só onde a linha é dado dele (conexões,
 * preferências, stakeholders, vínculos de pessoa) e ANONIMIZA nos registros de negócio: o titular
 * dono de uma oportunidade, criador de tarefa ou vendedor de meta some da trilha, a trilha fica.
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

describe("AUD11 — purga do titular: oculta o que é dele e o id dele no negócio, sem apagar", () => {
  it("titular dono de oportunidade de outro cliente: trilha fica, sem o id dele", async () => {
    const orgId = randomUUID();
    await migrator
      .insertInto("organizations")
      .values({ id: orgId, name: "AUD11 (teste)", slug: `aud11-${orgId.slice(0, 8)}` })
      .execute();
    orgs.push(orgId);
    const titular = randomUUID();
    const outro = randomUUID();
    const oppId = randomUUID();
    const taskId = randomUUID();
    const linhas: Array<[string, string, string, unknown]> = [
      [
        "insert",
        "opportunities",
        oppId,
        { old: null, new: { id: oppId, owner_user_id: titular, presales_user_id: outro } },
      ],
      [
        "update",
        "opportunities",
        oppId,
        { old: { owner_user_id: titular }, new: { owner_user_id: outro } },
      ],
      [
        "insert",
        "tasks",
        taskId,
        { old: null, new: { id: taskId, created_by_user_id: titular, assignee_user_id: titular } },
      ],
      ["insert", "sales_targets", randomUUID(), { old: null, new: { user_id: titular } }],
      [
        "insert",
        "integration_calendar_connections",
        randomUUID(),
        { old: null, new: { user_id: titular } },
      ],
      [
        "insert",
        "today_digest_preferences",
        randomUUID(),
        { old: null, new: { user_id: titular } },
      ],
      ["insert", "opportunities", randomUUID(), { old: null, new: { owner_user_id: outro } }],
    ];
    for (const [action, entity_table, entity_id, changes] of linhas) {
      await migrator
        .insertInto("audit_log")
        .values({
          organization_id: orgId,
          action,
          entity_table,
          entity_id,
          changes: JSON.stringify(changes),
        })
        .execute();
    }
    const conta = async (tabela: string) =>
      Number(
        (
          await sql<{ n: string }>`select count(*)::text n from audit_log
            where organization_id = ${orgId} and entity_table = ${tabela}`.execute(migrator)
        ).rows[0]!.n,
      );
    const comTitular = async () =>
      Number(
        (
          await sql<{ n: string }>`select count(*)::text n from audit_log
            where organization_id = ${orgId} and changes::text like ${"%" + titular + "%"}`.execute(
            migrator,
          )
        ).rows[0]!.n,
      );
    const oppAntes = await conta("opportunities");
    const tarefasAntes = await conta("tasks");
    const metasAntes = await conta("sales_targets");
    expect(await comTitular()).toBe(6);

    const r = await purgeSubjectAuditTrail({
      retentionDb: retention,
      organizationId: orgId,
      entityIds: [titular],
      localUserIds: [titular],
    });

    expect(r.auditEntriesDeleted).toBe(0); // nada se apaga
    expect(r.auditEntriesAnonymized).toBe(6); // 2 dele (agenda e digest), 2 de oportunidade, 1 tarefa, 1 meta
    expect(await conta("opportunities")).toBe(oppAntes);
    expect(await conta("tasks")).toBe(tarefasAntes);
    expect(await conta("sales_targets")).toBe(metasAntes);
    expect(await conta("integration_calendar_connections")).toBe(1);
    expect(await conta("today_digest_preferences")).toBe(1);
    expect(await comTitular()).toBe(0);
    // o outro usuário continua identificável, e o pseudônimo ocupa o lugar do titular
    const opp = await sql<{ owner: string; presales: string }>`
      select changes->'new'->>'owner_user_id' as owner, changes->'new'->>'presales_user_id' as presales
      from audit_log where organization_id = ${orgId} and entity_id = ${oppId} and action = 'insert'`.execute(
      migrator,
    );
    expect(opp.rows[0]!.presales).toBe(outro);
    expect(opp.rows[0]!.owner).not.toBe(titular);
    expect(opp.rows[0]!.owner).toMatch(/^[0-9a-f-]{36}$/);
  });
});
