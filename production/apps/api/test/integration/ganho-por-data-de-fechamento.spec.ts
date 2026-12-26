import { withTenant } from "db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccountFactsService } from "../../src/modules/account-intelligence/account-facts.service.js";
import { AnalysisSuggestionsService } from "../../src/modules/ai-analysis/analysis-suggestions.service.js";
import { TodayOverviewService } from "../../src/modules/today/today-overview.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** Ganho e perda contam na data do fechamento, mesmo com o negócio editado depois. */
describe("ganho conta pela data do fechamento, não pela última edição", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let companyId: string;
  const agora = new Date();
  const dia10 = (mesesAtras: number) =>
    new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - mesesAtras, 10, 12));

  beforeAll(async () => {
    org = await createSyntheticOrg("ganho-fechamento");
    companyId = await createSyntheticCompany(org, "Empresa (teste)", {});
    admin = await createSyntheticUser(org, `admin-${org.id.slice(0, 8)}@exemplo.test`, "org_admin");
    const db = getMigratorDb();
    const pipeline = await db
      .insertInto("pipelines")
      .values({ organization_id: org.id, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const etapa = async (order: number, type: "ganha" | "perdida") =>
      (
        await db
          .insertInto("stages")
          .values({
            organization_id: org.id,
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
      const opp = await db
        .insertInto("opportunities")
        .values({
          organization_id: org.id,
          name: `${status} há ${meses} meses`,
          company_id: companyId,
          pipeline_id: pipeline.id,
          stage_id: stageId,
          status,
          value,
          owner_user_id: admin.id,
          updated_at: agora,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await db
        .insertInto("opportunity_stage_history")
        .values({
          organization_id: org.id,
          opportunity_id: opp.id,
          to_stage_id: stageId,
          changed_at: dia10(meses),
        })
        .execute();
    }
  }, 30000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("sugestões de análise: a receita e a perda ficam no mês do fechamento", async () => {
    const mesSeguinte = dia10(1);
    const sugestoes = await new AnalysisSuggestionsService(getAppDb()).list(
      tenantOf(org, admin),
      admin.email,
      mesSeguinte,
    );
    expect(sugestoes.find((s) => s.key === "receita_ganha")).toMatchObject({
      previousValue: 100000,
      currentValue: 0,
    });
    expect(sugestoes.find((s) => s.key === "perdas")).toMatchObject({
      previousValue: 1,
      currentValue: 0,
    });
  });

  it("Meu Dia: o ganho 12m do ranking deixa de fora o ganho há 14 meses", async () => {
    const Servico = TodayOverviewService as unknown as new (db: unknown) => {
      buildTeamBlock(
        tenant: unknown,
        viewer: null,
      ): Promise<{ ranking: Array<{ userId: string; wonValue12m: number }> }>;
    };
    const { ranking } = await new Servico(getAppDb()).buildTeamBlock(tenantOf(org, admin), null);
    expect(ranking.find((r) => r.userId === admin.id)?.wonValue12m).toBe(100000);
  });

  it("inteligência da conta: ganhos e perdas em 12 meses", async () => {
    const service = new AccountFactsService(getAppDb());
    const metricas = await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
      service.collectMetricsForCompany(trx, companyId, agora),
    );
    expect(metricas).toMatchObject({ wonOpportunities12m: 1, lostOpportunities12m: 1 });
  });
});
