import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalysisSuggestionsService } from "../../src/modules/ai-analysis/analysis-suggestions.service.js";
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

/** "Receita ganha no mês" vira o mês no fuso da organização. */
describe("sugestões de análise na virada do mês", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("fuso-do-corte");
    const companyId = await createSyntheticCompany(org, "Empresa (teste)", {});
    admin = await createSyntheticUser(org, `admin-${org.id.slice(0, 8)}@exemplo.test`, "org_admin");
    const db = getMigratorDb();
    const pipeline = await db
      .insertInto("pipelines")
      .values({ organization_id: org.id, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const stage = await db
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: pipeline.id,
        key: "ganha",
        name: "ganha",
        stage_order: 1,
        type: "ganha",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    // 31/12 20h30, 31/12 21h30 e 01/01 00h30 em São Paulo.
    for (const [value, instante] of [
      ["10", "2025-12-31T23:30:00Z"],
      ["100", "2026-01-01T00:30:00Z"],
      ["1000", "2026-01-01T03:30:00Z"],
    ] as const) {
      const opp = await db
        .insertInto("opportunities")
        .values({
          organization_id: org.id,
          name: `Negócio ${value}`,
          company_id: companyId,
          pipeline_id: pipeline.id,
          stage_id: stage.id,
          status: "ganha",
          value,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await db
        .insertInto("opportunity_stage_history")
        .values({
          organization_id: org.id,
          opportunity_id: opp.id,
          to_stage_id: stage.id,
          changed_at: new Date(instante),
        })
        .execute();
    }
  }, 30000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const receita = async (agora: string) => {
    const sugestoes = await new AnalysisSuggestionsService(getAppDb()).list(
      tenantOf(org, admin),
      admin.email,
      new Date(agora),
    );
    return sugestoes.find((s) => s.key === "receita_ganha");
  };

  it("às 21h30 de 31/12 o mês corrente ainda é dezembro", async () => {
    // O mês corrente não tem limite superior: o negócio de 00h30, ainda no futuro, também entra.
    expect(await receita("2026-01-01T00:30:00Z")).toMatchObject({
      currentValue: 1110,
      previousValue: 0,
    });
  });

  it("às 00h30 de 01/01 o mês corrente é janeiro", async () => {
    expect(await receita("2026-01-01T03:30:00Z")).toMatchObject({
      currentValue: 1000,
      previousValue: 110,
    });
  });
});
