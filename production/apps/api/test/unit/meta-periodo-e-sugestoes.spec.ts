import { describe, expect, it, vi } from "vitest";

const linhas = vi.hoisted(() => ({ atual: {} as unknown }));
vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  withTenant: async () => linhas.atual,
}));

const { periodoDaMeta } = await import("../../src/modules/today/today-overview-targets.js");
vi.mock("../../src/modules/permissions/opportunity-scope.js", () => ({
  resolveOpportunityViewer: vi.fn(),
  resolveOpportunityScopeCondition: vi.fn().mockResolvedValue(null),
}));
const { AnalysisSuggestionsService } =
  await import("../../src/modules/ai-analysis/analysis-suggestions.service.js");

describe("Meu Dia, período da meta", () => {
  it("coluna date (Date no driver) não vira o ano 2001", () => {
    const periodo = periodoDaMeta({
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
    } as never);
    expect(periodo).toEqual({ periodStart: "2026-12-01", periodEnd: "2026-12-31" });
  });
});

describe("Análise de IA, sugestões", () => {
  it("perda que sobe é piora, e base zero não vira 100%", async () => {
    linhas.atual = {
      opportunities: { lostCurrent: 3, lostPrevious: 0 },
      meetings: { current: 0, previous: 0 },
    };
    const [perdas] = await new AnalysisSuggestionsService({} as never).list(
      { organizationId: "o" } as never,
      "admin@exemplo.test",
    );
    expect(perdas).toMatchObject({ direction: "alta", good: false, changePct: null });
    expect(perdas!.detail).not.toContain("100%");
    expect(perdas!.prompt).not.toContain("100%");
  });
});
