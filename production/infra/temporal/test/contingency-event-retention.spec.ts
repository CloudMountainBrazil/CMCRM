import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import {
  CONTINGENCY_EVENT_RETENTION_DAYS,
  purgeConfirmedContingencyEvents,
} from "../src/privacy/contingency-event-retention.js";

/**
 * F4 do CMIaM, C6 (regra 2): retenção de `iam_contingency_event`. Postgres de teste real; o job roda
 * pela role `cmcrm_retention` (a MESMA do worker) e o relógio é injetado, nunca `Date.now()`.
 * Prova: pendente NUNCA apaga por idade (nem com 400 dias); confirmado há 89 dias fica; confirmado há 91
 * dias sai, em lote (`batchSize` 2 sobre 5 linhas); o isolamento por organização vale; a idade é a
 * constante de 90 dias do código.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

const DIA = 86_400_000;
let db: Kysely<Database>;
let migrator: Kysely<Database>;
let retention: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
});
afterEach(async () => {
  while (orgs.length > 0) {
    await migrator.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
  }
});
afterAll(async () => {
  await db.destroy();
  await migrator.destroy();
  await retention.destroy();
});

async function novaOrg(): Promise<{ orgId: string; userId: string }> {
  const orgId = randomUUID();
  await migrator
    .insertInto("organizations")
    .values({ id: orgId, name: "retenção contingência (teste C6)", slug: `ret-${orgId.slice(0, 8)}` })
    .execute();
  orgs.push(orgId);
  const u = await migrator
    .insertInto("users")
    .values({
      organization_id: orgId,
      email: `u-${orgId.slice(0, 8)}@ret.test`,
      name: "u",
      role: "member",
      is_master_email: false,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return { orgId, userId: u.id };
}

async function evento(
  orgId: string,
  userId: string,
  agora: number,
  confirmadoHaDias: number | null,
  extra: { kind?: string; outcome?: string; code?: boolean } = {},
): Promise<string> {
  const id = randomUUID();
  const kind = extra.kind ?? "login_success";
  await migrator
    .insertInto("iam_contingency_event")
    .values({
      organization_id: orgId,
      contingency_event_id: id,
      local_user_id: userId,
      kind,
      identity_epoch: 1,
      occurred_at: new Date(agora - 400 * DIA).toISOString(),
      outcome: extra.outcome ?? "success",
      code_id: kind === "contingency_code_used" ? randomUUID() : null,
    })
    .execute();
  if (confirmadoHaDias !== null) {
    await migrator
      .updateTable("iam_contingency_event")
      .set({
        reconcile_outcome: kind === "contingency_code_used" ? "code_consumed" : "accepted",
        reconciled_at: new Date(agora - confirmadoHaDias * DIA).toISOString(),
      })
      .where("contingency_event_id", "=", id)
      .execute();
  }
  return id;
}

const existentes = async (orgId: string) =>
  new Set(
    (
      await migrator
        .selectFrom("iam_contingency_event")
        .select("contingency_event_id")
        .where("organization_id", "=", orgId)
        .execute()
    ).map((l) => l.contingency_event_id),
  );

describe("C6: retenção de iam_contingency_event", () => {
  it("a idade é 90 dias, fixa no código", () => {
    expect(CONTINGENCY_EVENT_RETENTION_DAYS).toBe(90);
  });

  it("pendente nunca apaga por idade; 89 dias fica; 91 dias sai; só a organização pedida", async () => {
    const agora = Date.parse("2026-11-19T12:00:00Z");
    const a = await novaOrg();
    const b = await novaOrg();
    const pendenteAntigo = await evento(a.orgId, a.userId, agora, null);
    const pendenteCodigo = await evento(a.orgId, a.userId, agora, null, { kind: "contingency_code_used" });
    const aos89 = await evento(a.orgId, a.userId, agora, 89);
    const aos91 = await evento(a.orgId, a.userId, agora, 91);
    const rejeitado = await evento(a.orgId, a.userId, agora, 200, { outcome: "success" });
    await migrator
      .updateTable("iam_contingency_event")
      .set({ reconcile_outcome: "rejected" })
      .where("contingency_event_id", "=", rejeitado)
      .execute();
    const deB = await evento(b.orgId, b.userId, agora, 500);

    const r = await purgeConfirmedContingencyEvents({
      db,
      retentionDb: retention,
      organizationId: a.orgId,
      now: () => agora,
    });
    expect(r).toEqual({ organizationsScanned: 1, deleted: 2 });
    const restam = await existentes(a.orgId);
    expect(restam).toEqual(new Set([pendenteAntigo, pendenteCodigo, aos89]));
    expect(restam.has(aos91)).toBe(false);
    expect(restam.has(rejeitado)).toBe(false);
    // A outra organização não foi tocada por uma varredura de `a`.
    expect((await existentes(b.orgId)).has(deB)).toBe(true);

    // Varredura sem organização: pega todas; e rerodar não apaga mais nada.
    const todas = await purgeConfirmedContingencyEvents({ db, retentionDb: retention, now: () => agora });
    expect(todas.deleted).toBeGreaterThanOrEqual(1);
    expect((await existentes(b.orgId)).has(deB)).toBe(false);
    const de = await purgeConfirmedContingencyEvents({
      db,
      retentionDb: retention,
      organizationId: a.orgId,
      now: () => agora,
    });
    expect(de.deleted).toBe(0);
  });

  it("o relógio manda: 89 dias hoje, 91 dias depois de 2 dias; e o lote pequeno apaga tudo em várias passadas", async () => {
    const agora = Date.parse("2026-11-19T12:00:00Z");
    const a = await novaOrg();
    for (let i = 0; i < 5; i++) await evento(a.orgId, a.userId, agora, 89);
    const hoje = await purgeConfirmedContingencyEvents({
      db,
      retentionDb: retention,
      organizationId: a.orgId,
      now: () => agora,
      batchSize: 2,
    });
    expect(hoje.deleted).toBe(0);
    expect((await existentes(a.orgId)).size).toBe(5);
    const depois = await purgeConfirmedContingencyEvents({
      db,
      retentionDb: retention,
      organizationId: a.orgId,
      now: () => agora + 2 * DIA,
      batchSize: 2,
    });
    expect(depois.deleted).toBe(5);
    expect((await existentes(a.orgId)).size).toBe(0);
  });

  it("cmcrm_retention só tem SELECT e DELETE nesta tabela; a API (cmcrm_app) continua sem DELETE", async () => {
    const { orgId, userId } = await novaOrg();
    const id = await evento(orgId, userId, Date.now(), 1);
    // INSERT/UPDATE pela role de retenção: negado.
    await expect(
      retention
        .updateTable("iam_contingency_event")
        .set({ outcome: "x" })
        .where("contingency_event_id", "=", id)
        .execute(),
    ).rejects.toThrow(/permission denied/);
    // DELETE pelo `cmcrm_app`: negado.
    await expect(
      db.deleteFrom("iam_contingency_event").where("contingency_event_id", "=", id).execute(),
    ).rejects.toThrow(/permission denied/);
  });
});
