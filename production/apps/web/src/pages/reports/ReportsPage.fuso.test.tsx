import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

/** O mês que abre em "Atividade por vendedor" é o do fuso da organização. */
const atividade = vi.fn((..._periodo: unknown[]) => Promise.resolve([]));
let organizacao = () => Promise.resolve({ timezone: "America/Sao_Paulo" });

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useSearch: () => "atividade-vendedor",
}));
vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<typeof import("../../shell/useSession.js")>()),
  useUsuarioDaSessao: () => ({ user: null, loading: false, erro: null }),
}));
vi.mock("../../shell/PageChromeContext.js", () => ({ usePageChrome: () => undefined }));
vi.mock("../../api/organizations.js", () => ({ getMyOrganization: () => organizacao() }));
vi.mock("../../api/users-teams.js", () => ({
  listTeams: () => Promise.resolve([]),
  listUsers: () => Promise.resolve([]),
}));
vi.mock("../../api/analytics.js", () => ({
  getPipelineOverview: () =>
    Promise.resolve({
      openPipelineValue: 0,
      wonValue: 0,
      riskyOpportunitiesCount: 0,
      overdueTasksCount: 0,
      companiesCount: 0,
      openOpportunitiesCount: 0,
      funnel: [],
      distributionByStage: [],
      distributionByOrigin: [],
      distributionBySeller: [],
      distributionByTeam: [],
    }),
  getPipelineRisk: () =>
    Promise.resolve({
      items: [],
      totalValueAtRisk: 0,
      valueAtRiskBySeverity: {},
      countsBySeverity: {},
      historyAvailable: true,
    }),
  getDataQuality: () =>
    Promise.resolve({
      groups: [],
      totalIssues: 0,
      totalFinancialImpact: 0,
      distinctOpportunityImpact: 0,
      countsBySeverity: {},
      opportunitiesWithoutNextAction: [],
      peopleWithoutPhone: [],
      ambiguousLeads: [],
      companiesWithoutGroup: [],
    }),
  getClosingMetrics: () => Promise.reject(new Error("fora do caso")),
  getForecast: () => Promise.resolve([]),
  getSellerActivity: atividade,
  getLeadOriginPerformance: () => Promise.resolve([]),
  getHealthTrend: () => Promise.reject(new Error("fora do caso")),
  runBulkAction: vi.fn(),
}));

const { ReportsPage } = await import("./ReportsPage.js");

function abrirAs21h30De31DeDezembro() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T00:30:00Z"));
  render(<ReportsPage />);
}

afterEach(() => {
  vi.useRealTimers();
  atividade.mockClear();
});

describe("Relatórios, período inicial da atividade por vendedor", () => {
  it("às 21h30 de 31/12 em São Paulo abre em dezembro", async () => {
    abrirAs21h30De31DeDezembro();
    await waitFor(() => expect(screen.getByLabelText("De")).toHaveValue("2026-12-01"));
    expect(screen.getByLabelText("Até")).toHaveValue("2026-12-31");
    expect(atividade).toHaveBeenCalled();
    for (const chamada of atividade.mock.calls) {
      expect(chamada).toEqual(["2026-12-01", "2026-12-31"]);
    }
  });

  it("sem a organização, não manda período: o servidor escolhe o mês", async () => {
    organizacao = () => Promise.reject(new Error("indisponível"));
    abrirAs21h30De31DeDezembro();
    await screen.findByLabelText("De");
    expect(atividade).toHaveBeenCalledWith(undefined, undefined);
  });
});
