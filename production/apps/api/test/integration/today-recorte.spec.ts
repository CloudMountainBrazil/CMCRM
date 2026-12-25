import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AnalysisSuggestionsService } from "../../src/modules/ai-analysis/analysis-suggestions.service.js";
import { TodayOverviewService } from "../../src/modules/today/today-overview.service.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * Achado da QUALITY (25/12/2026): o Meu Dia mostrava a quem só vê a própria carteira o nome, a
 * nota e o motivo de "contas em risco" dos outros. O recorte é o MESMO das listas de Empresas e
 * de Oportunidades.
 */
describe("Meu Dia e sugestões de análise: recorte por quem olha", () => {
  let org: SyntheticOrg;
  const emails: Record<string, string> = {};

  beforeAll(async () => {
    org = await createSyntheticOrg("recorte-meu-dia");
    const db = getMigratorDb();
    const stage = await createSyntheticPipelineStage(org, "Funil", "Etapa", 1);
    const ids: Record<string, string> = {};
    for (const nome of ["admin", "gestor", "vendedor", "colega", "fora", "semcarteira"]) {
      emails[nome] = `${nome}-${org.id.slice(0, 8)}@exemplo.test`;
      const user = await createSyntheticUser(
        org,
        emails[nome]!,
        nome === "admin" ? "org_admin" : "member",
      );
      ids[nome] = user.id;
      if (nome === "gestor") await assignProfileBySlug(org, user.id, "gestor-comercial");
      else if (nome !== "admin") await assignProfileBySlug(org, user.id, "executivo-comercial");
    }
    const equipe = await createSyntheticTeam(org, "Equipe", ids.gestor);
    await assignUserToTeam(ids.vendedor!, equipe);
    await assignUserToTeam(ids.colega!, equipe);

    // Seis contas em risco: a do vendedor é a de MENOR risco, para o corte de 5 a excluir
    // se o recorte for aplicado depois dele.
    const contas: Array<[string, string, boolean]> = [
      ["vendedor", "Conta do vendedor", false],
      ["colega", "Conta do colega 1", true],
      ["colega", "Conta do colega 2", true],
      ["fora", "Conta de fora 1", true],
      ["fora", "Conta de fora 2", true],
      ["fora", "Conta de fora 3", true],
    ];
    for (const [dono, nome, irregular] of contas) {
      const companyId = await createSyntheticCompany(org, nome);
      await db
        .updateTable("companies")
        .set({ owner_user_id: ids[dono]! })
        .where("id", "=", companyId)
        .execute();
      await db
        .insertInto("account_health_snapshots")
        .values({
          organization_id: org.id,
          company_id: companyId,
          captured_on: new Date().toISOString().slice(0, 10),
          metrics: JSON.stringify({ registrationIrregular: irregular }),
        })
        .execute();
      const opp = await createSyntheticOpportunity(org, companyId, stage, `Negócio: ${nome}`);
      await db
        .updateTable("opportunities")
        .set({ owner_user_id: ids[dono]! })
        .where("id", "=", opp)
        .execute();
    }
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  function meuDia(quem: string) {
    const vazio = () => vi.fn().mockResolvedValue([]);
    const service = new TodayOverviewService(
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
      { forecast: vazio() } as never,
      { listPendingForToday: vazio() } as never,
    );
    return service.getOverview(tenantOf(org), emails[quem]!);
  }

  const contas = async (quem: string) =>
    (await meuDia(quem)).focus.accountsAtRisk.map((c) => c.name).sort();
  const negocios = async (quem: string) => {
    const dia = await meuDia(quem);
    return {
      foco: dia.focus.opportunities.map((o) => o.name),
      total: dia.commercial.originDistribution.reduce((soma, o) => soma + o.value, 0),
    };
  };

  it("contas em risco: sem carteira vê zero; vendedor vê só as suas", async () => {
    expect(await contas("semcarteira")).toEqual([]);
    expect(await contas("vendedor")).toEqual(["Conta do vendedor"]);
    expect(await contas("colega")).toEqual(["Conta do colega 1", "Conta do colega 2"]);
  });

  it("contas em risco: gestor e administrador seguem a lista de Empresas (5 de 6)", async () => {
    // A lista de Empresas não recorta o gestor; a equipe está dentro do que ele vê.
    expect(await contas("gestor")).toHaveLength(5);
    expect(await contas("admin")).toHaveLength(5);
  });

  it("negócios do Meu Dia: vendedor os seus, gestor a equipe, administrador tudo", async () => {
    expect((await negocios("semcarteira")).total).toBe(0);
    expect(await negocios("vendedor")).toEqual({
      foco: ["Negócio: Conta do vendedor"],
      total: 1,
    });
    const gestor = await negocios("gestor");
    expect(gestor.total).toBe(3);
    expect(gestor.foco.join()).not.toContain("de fora");
    expect((await negocios("admin")).total).toBe(6);
  });

  it("sugestões de análise: número da organização só para quem vê a organização", async () => {
    const sugestoes = new AnalysisSuggestionsService(getAppDb());
    const de = (quem: string) => sugestoes.list(tenantOf(org), emails[quem]!);
    expect(await de("vendedor")).toEqual([]);
    expect(await de("gestor")).toEqual([]);
    expect((await de("admin")).length).toBeGreaterThan(0);
  });
});
