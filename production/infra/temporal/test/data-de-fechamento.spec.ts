import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { executeReadToolQueryWinRateSeries } from "../src/ai/agent-runtime.js";

/** A série de taxa de vitória da IA conta no mesmo mês que as metas da API (banco de teste). */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
const orgId = randomUUID();

describe("IA: série de taxa de vitória com negócio reaberto", () => {
  beforeAll(async () => {
    migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
    appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
    await migratorDb
      .insertInto("organizations")
      .values({ id: orgId, name: "data-fechamento IA (teste)", slug: `data-ia-${orgId.slice(0, 8)}` })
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
    const mk = async (order: number, type: "aberta" | "ganha" | "perdida") =>
      (
        await migratorDb
          .insertInto("stages")
          .values({
            organization_id: orgId,
            pipeline_id: pipeline.id,
            key: type,
            name: type,
            stage_order: order,
            type,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    const aberta = await mk(1, "aberta");
    const ganha = await mk(2, "ganha");
    const perdida = await mk(3, "perdida");
    const opp = await migratorDb
      .insertInto("opportunities")
      .values({
        organization_id: orgId,
        name: "Reaberto",
        company_id: company.id,
        pipeline_id: pipeline.id,
        stage_id: ganha,
        status: "ganha",
        value: "100000",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    for (const [to, dia] of [
      [perdida, "2025-11-10"],
      [aberta, "2025-11-20"],
      [ganha, "2025-12-10"],
    ] as const) {
      await migratorDb
        .insertInto("opportunity_stage_history")
        .values({
          organization_id: orgId,
          opportunity_id: opp.id,
          to_stage_id: to,
          changed_at: new Date(`${dia}T12:00:00Z`),
        })
        .execute();
    }
  });

  afterAll(async () => {
    await migratorDb.destroy();
    await appDb.destroy();
  });

  it("perdido em novembro, reaberto, ganho em dezembro: um ganho em dezembro e nada em novembro", async () => {
    const serie = await executeReadToolQueryWinRateSeries(
      appDb,
      { organizationId: orgId } as never,
      null,
      { periodStart: "2025-11-01", periodEnd: "2025-12-31", bucket: "month" },
    );
    expect(serie).toMatchObject({ buckets: [{ bucketKey: "2025-12", won: 1, lost: 0 }] });
  });
});
