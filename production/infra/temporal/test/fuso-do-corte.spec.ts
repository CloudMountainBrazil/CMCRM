import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { executeReadToolQueryWinRateSeries } from "../src/ai/agent-runtime.js";
import { copilotSellerPerformance } from "../src/ai/copilot-scoped-tools.js";

/** A IA corta mês, trimestre e ano no fuso da organização (banco de teste). */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
const orgId = randomUUID();
const adminId = randomUUID();
// Horário de São Paulo: 30/09 21h30, 31/12 20h30, 31/12 21h30 e 01/01 00h30.
const instantes = [
  "2025-10-01T00:30:00Z",
  "2025-12-31T23:30:00Z",
  "2026-01-01T00:30:00Z",
  "2026-01-01T03:30:00Z",
];

describe("IA: corte de mês, trimestre e ano no fuso da organização", () => {
  beforeAll(async () => {
    migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
    appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
    await migratorDb
      .insertInto("organizations")
      .values({ id: orgId, name: "fuso IA (teste)", slug: `fuso-ia-${orgId.slice(0, 8)}` })
      .execute();
    await migratorDb
      .insertInto("users")
      .values({
        id: adminId,
        organization_id: orgId,
        email: `admin-${orgId.slice(0, 8)}@exemplo.test`,
        name: "Admin",
        role: "org_admin",
      })
      .execute();
    const company = await migratorDb
      .insertInto("companies")
      .values({ organization_id: orgId, name: "Empresa" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const pipeline = await migratorDb
      .insertInto("pipelines")
      .values({ organization_id: orgId, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const stage = await migratorDb
      .insertInto("stages")
      .values({
        organization_id: orgId,
        pipeline_id: pipeline.id,
        key: "ganha",
        name: "ganha",
        stage_order: 1,
        type: "ganha",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    for (const instante of instantes) {
      const opp = await migratorDb
        .insertInto("opportunities")
        .values({
          organization_id: orgId,
          name: instante,
          company_id: company.id,
          pipeline_id: pipeline.id,
          stage_id: stage.id,
          status: "ganha",
          value: "1",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await migratorDb
        .insertInto("opportunity_stage_history")
        .values({
          organization_id: orgId,
          opportunity_id: opp.id,
          to_stage_id: stage.id,
          changed_at: new Date(instante),
        })
        .execute();
      await migratorDb
        .insertInto("tasks")
        .values({
          organization_id: orgId,
          title: instante,
          assignee_user_id: adminId,
          created_by_user_id: adminId,
          status: "concluida",
          completed_at: new Date(instante),
        })
        .execute();
    }
  });

  afterAll(async () => {
    vi.useRealTimers();
    await migratorDb.destroy();
    await appDb.destroy();
  });

  const serie = async (bucket: string) => {
    const r = (await executeReadToolQueryWinRateSeries(
      appDb,
      { organizationId: orgId } as never,
      null,
      { periodStart: "2025-07-01", periodEnd: "2026-03-31", bucket },
    )) as { buckets: Array<{ bucketKey: string; won: number }> };
    return r.buckets.map((b) => [b.bucketKey, b.won]);
  };

  it("série por mês, trimestre e ano", async () => {
    expect(await serie("month")).toEqual([
      ["2025-09", 1],
      ["2025-12", 2],
      ["2026-01", 1],
    ]);
    expect(await serie("quarter")).toEqual([
      ["2025-T3", 1],
      ["2025-T4", 2],
      ["2026-T1", 1],
    ]);
    expect(await serie("year")).toEqual([
      ["2025", 3],
      ["2026", 1],
    ]);
  });

  it("desempenho do vendedor: período pedido e mês corrente", async () => {
    const dezembro = {
      periodStart: "2025-12-01",
      periodEnd: "2025-12-31",
      ranking: [{ tasksCompletedCount: 2 }],
    };
    expect(
      await copilotSellerPerformance(appDb, orgId, adminId, {
        periodStart: "2025-12-01",
        periodEnd: "2025-12-31",
      }),
    ).toMatchObject(dezembro);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:30:00Z"));
    expect(await copilotSellerPerformance(appDb, orgId, adminId, {})).toMatchObject(dezembro);
  });
});
