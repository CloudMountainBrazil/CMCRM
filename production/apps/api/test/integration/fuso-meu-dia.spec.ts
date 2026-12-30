import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { SalesTargetsService } from "../../src/modules/sales-targets/sales-targets.service.js";
import { TodayOverviewService } from "../../src/modules/today/today-overview.service.js";
import { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Do fuso gravado na organização até o que o Meu Dia devolve: metas, realizado e data de fechamento
 * vêm do banco, pelos serviços reais. Às 03h30 UTC de 01/01 ainda é 31/12 em Manaus, e já é janeiro
 * em São Paulo.
 */
describe("Meu Dia usa o fuso da organização", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("fuso-meu-dia");
    const db = getMigratorDb();
    await db
      .updateTable("organizations")
      .set({ timezone: "America/Manaus" })
      .where("id", "=", org.id)
      .execute();
    admin = await createSyntheticUser(org, `admin-${org.id.slice(0, 8)}@exemplo.test`, "org_admin");
    const funil = await createSyntheticPipelineStage(org);
    const ganha = await db
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: funil.pipelineId,
        key: "ganha",
        name: "ganha",
        stage_order: 9,
        type: "ganha",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const empresa = await createSyntheticCompany(org, "Empresa (teste)");
    const negocio = await createSyntheticOpportunity(org, empresa, funil, "Negócio de 31/12");
    await db
      .updateTable("opportunities")
      .set({ stage_id: ganha.id, status: "ganha", value: "100" })
      .where("id", "=", negocio)
      .execute();
    // Ganho às 23h de 31/12 em Manaus.
    await db
      .insertInto("opportunity_stage_history")
      .values({
        organization_id: org.id,
        opportunity_id: negocio,
        to_stage_id: ganha.id,
        changed_at: new Date("2027-01-01T03:00:00.000Z"),
      })
      .execute();
    for (const [inicio, fim, valor] of [
      ["2027-01-01", "2027-01-31", "222"],
      ["2026-12-01", "2026-12-31", "111"],
    ] as const) {
      for (const pessoal of [false, true]) {
        await db
          .insertInto("sales_targets")
          .values({
            organization_id: org.id,
            period_start: inicio,
            period_end: fim,
            target_value: valor,
            ...(pessoal ? { user_id: admin.id, source: "pessoal" as const } : {}),
          })
          .execute();
      }
    }
  }, 30000);

  afterAll(async () => {
    vi.useRealTimers();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("na última noite do mês, Meta vigente e Minhas metas seguem em dezembro", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T03:30:00.000Z"));
    const vazio = () => vi.fn().mockResolvedValue([]);
    const nada = null as never;
    const oportunidades = new OpportunitiesService(
      getAppDb(),
      new ValueTrailService(getAppDb()),
      nada,
    );
    const analytics = new AnalyticsService(
      oportunidades,
      nada,
      { list: vazio() } as never,
      nada,
      nada,
      { listUsers: vazio() } as never,
      nada,
      { list: vazio() } as never,
      { list: vazio(), firstResponseHours: vi.fn().mockResolvedValue([]) } as never,
      new SalesTargetsService(getAppDb()),
      nada,
      nada,
    );
    const meuDia = new TodayOverviewService(
      getAppDb(),
      { getMetrics: vi.fn().mockResolvedValue({}), getRecommendations: vazio() } as never,
      { get: vi.fn().mockResolvedValue({ hiddenBlocks: [] }) } as never,
      { get: vi.fn().mockResolvedValue({ lines: [] }) } as never,
      { list: vazio() } as never,
      { listMyDay: vi.fn().mockResolvedValue({ overdue: [], dueToday: [] }) } as never,
      { listToday: vazio() } as never,
      { list: vazio() } as never,
      { list: vazio() } as never,
      { list: vazio() } as never,
      analytics,
      { listPendingForToday: vazio() } as never,
    );

    const dia = await meuDia.getOverview(tenantOf(org, admin), admin.email);

    expect(dia.commercial.monthTarget).toMatchObject({ targetValue: 111, actualValue: 100 });
    expect(dia.personalTargets[0]).toMatchObject({ periodStart: "2026-12-01" });
  });
});
