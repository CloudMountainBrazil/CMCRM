import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { captureAccountHealthSnapshots } from "../src/health/account-health-snapshot.js";
import { executeReadToolQueryTopAccounts } from "../src/ai/agent-runtime.js";

/** Retrato de saúde e ranking de contas da IA contam pela data do fechamento (banco de teste). */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
const orgId = randomUUID();

describe("ganho conta pela data do fechamento, não pela última edição", () => {
  const agora = new Date();
  const dia10 = (mesesAtras: number) =>
    new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - mesesAtras, 10, 12));

  beforeAll(async () => {
    migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
    appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
    await migratorDb
      .insertInto("organizations")
      .values({ id: orgId, name: "ganho por data (teste)", slug: `ganho-ia-${orgId.slice(0, 8)}` })
      .execute();
    const companyId = (
      await migratorDb
        .insertInto("companies")
        .values({ organization_id: orgId, name: "Empresa", is_strategic: true })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const pipeline = await migratorDb
      .insertInto("pipelines")
      .values({ organization_id: orgId, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const etapa = async (order: number, type: "ganha" | "perdida") =>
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
    const ganha = await etapa(1, "ganha");
    const perdida = await etapa(2, "perdida");
    // Fechados há 2 e há 14 meses, todos editados hoje.
    for (const [status, stageId, meses, value] of [
      ["ganha", ganha, 2, "100000"],
      ["ganha", ganha, 14, "70000"],
      ["perdida", perdida, 2, "1"],
      ["perdida", perdida, 14, "1"],
    ] as const) {
      const opp = await migratorDb
        .insertInto("opportunities")
        .values({
          organization_id: orgId,
          name: `${status} há ${meses} meses`,
          company_id: companyId,
          pipeline_id: pipeline.id,
          stage_id: stageId,
          status,
          value,
          updated_at: agora,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await migratorDb
        .insertInto("opportunity_stage_history")
        .values({
          organization_id: orgId,
          opportunity_id: opp.id,
          to_stage_id: stageId,
          changed_at: dia10(meses),
        })
        .execute();
    }
  });

  afterAll(async () => {
    await migratorDb.destroy();
    await appDb.destroy();
  });

  it("retrato de saúde da conta: ganhos e perdas em 12 meses", async () => {
    const resultado = await captureAccountHealthSnapshots(appDb, orgId);
    expect(resultado.errors).toEqual([]);
    const linha = await migratorDb
      .selectFrom("account_health_snapshots")
      .select("metrics")
      .where("organization_id", "=", orgId)
      .executeTakeFirstOrThrow();
    expect(linha.metrics).toMatchObject({ wonOpportunities12m: 1, lostOpportunities12m: 1 });
  });

  it("IA, ranking de contas: valor e quantidade ganhos em 12 meses", async () => {
    const admin = await migratorDb
      .insertInto("users")
      .values({ organization_id: orgId, email: `ranking-${orgId}@teste.local`, name: "Admin", role: "org_admin" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const contas = await executeReadToolQueryTopAccounts(
      appDb,
      { organizationId: orgId } as never,
      admin.id,
      {},
    );
    expect(contas).toMatchObject([{ wonValue12m: 100000, wonCount12m: 1 }]);
  });
});
