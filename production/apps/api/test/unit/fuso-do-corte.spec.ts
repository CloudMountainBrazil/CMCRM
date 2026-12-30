import { afterEach, describe, expect, it, vi } from "vitest";
import { fimDoPeriodo, inicioDoPeriodo } from "db";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { ReportDefinitionsService } from "../../src/modules/report-definitions/report-definitions.service.js";

/** Mês, trimestre e ano são cortados no fuso da organização, não em UTC. */
const fechado = (value: number, closedAt: string) => ({
  id: closedAt,
  ownerUserId: "u1",
  stageType: "ganha",
  value,
  currency: "BRL",
  closedAt,
  createdAt: "2025-01-01T12:00:00Z",
  outcomeReason: null,
});
// Horário de São Paulo: 30/09 21h30, 31/12 20h30, 31/12 21h30 e 01/01 00h30.
const fechados = [
  fechado(1, "2025-10-01T00:30:00Z"),
  fechado(10, "2025-12-31T23:30:00Z"),
  fechado(100, "2026-01-01T00:30:00Z"),
  fechado(1000, "2026-01-01T03:30:00Z"),
];

const periodos = [
  ["2025-07-01", "2025-09-30", 1],
  ["2025-12-01", "2025-12-31", 110],
  ["2025-10-01", "2025-12-31", 110],
  ["2025-01-01", "2025-12-31", 111],
  ["2026-01-01", "2026-01-31", 1000],
  ["2026-01-01", "2026-03-31", 1000],
  ["2026-01-01", "2026-12-31", 1000],
] as const;

const tenant = { organizationId: "org" };
const vazio = { list: async () => [] };

function montar(metas: unknown[] = []) {
  const opportunities = {
    fusoDaOrganizacao: async () => "America/Sao_Paulo",
    listClosed: async () => fechados,
    list: async () => [],
    listAddendumDeltas: async () => [],
  };
  const reunioes = {
    list: async () => fechados.map((f) => ({ createdByUserId: "u1", scheduledAt: f.closedAt })),
  };
  const Servico = AnalyticsService as unknown as new (...args: unknown[]) => AnalyticsService;
  const analytics = new Servico(
    opportunities,
    vazio,
    vazio,
    vazio,
    vazio,
    { listUsers: async () => [] },
    vazio,
    reunioes,
    { ...vazio, firstResponseHours: async () => [] },
    { list: async () => metas },
  );
  return { analytics, opportunities };
}

afterEach(() => vi.useRealTimers());

describe("corte de mês, trimestre e ano no fuso da organização", () => {
  it("relatório de fechamento", async () => {
    const { analytics } = montar();
    for (const [de, ate, receita] of periodos) {
      const r = await analytics.closingMetrics(tenant, "a@exemplo.test", de, ate);
      const total = { 1: 1, 110: 2, 111: 3, 1000: 1 }[receita];
      expect(r, `${de} a ${ate}`).toMatchObject({ wonCount: total });
    }
  });

  it("metas", async () => {
    const metas = periodos.map(([de, ate], i) => ({
      id: String(i),
      metricKey: "receita_ganha",
      periodStart: new Date(`${de}T00:00:00Z`),
      periodEnd: new Date(`${ate}T00:00:00Z`),
      targetValue: "1000",
      userId: null,
      teamId: null,
      parentTargetId: null,
      source: "lider",
    }));
    const r = await montar(metas).analytics.forecast(tenant, "a@exemplo.test");
    expect(r.map((m) => m.actualValue)).toEqual(periodos.map((p) => p[2]));
  });

  it("meta que começa em 01/01 ainda não começou às 21h30 de 31/12", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:30:00Z"));
    const meta = {
      id: "1",
      metricKey: "receita_ganha",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-01-31T00:00:00Z"),
      targetValue: "1000",
      userId: null,
      teamId: null,
      parentTargetId: null,
    };
    const [r] = await montar([meta]).analytics.forecast(tenant, "a@exemplo.test");
    expect(r?.status).toBe("nao_iniciada");
  });

  it("atividade por vendedor: período pedido e mês corrente", async () => {
    const { analytics } = montar();
    const dezembro = await analytics.sellerActivity(
      tenant,
      "a@exemplo.test",
      "2025-12-01",
      "2025-12-31",
    );
    expect(dezembro[0]?.meetingsCount).toBe(2);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:30:00Z"));
    const corrente = await analytics.sellerActivity(tenant, "a@exemplo.test");
    expect(corrente[0]?.meetingsCount).toBe(2);
  });

  it("evolução da taxa de vitória", async () => {
    const { analytics, opportunities } = montar();
    const Servico = ReportDefinitionsService as unknown as new (
      ...args: unknown[]
    ) => ReportDefinitionsService;
    const r = await new Servico(null, analytics, opportunities).preview(tenant, "a@exemplo.test", {
      metric: "win_rate_trend",
      chartType: "linha",
      periodStart: "2025-09-01",
      periodEnd: "2026-01-31",
    } as never);
    expect(r.table.rows.map((linha) => [linha[0], linha[1]])).toEqual([
      ["2025-09", 1],
      ["2025-12", 2],
      ["2026-01", 1],
    ]);
  });

  it("horário de verão: cada dia é cortado com o deslocamento dele", () => {
    // Nova York: UTC-5 até 08/03/2026, UTC-4 até 01/11/2026, depois UTC-5.
    const fuso = "America/New_York";
    expect(inicioDoPeriodo("2026-03-01", fuso).toISOString()).toBe("2026-03-01T05:00:00.000Z");
    expect(fimDoPeriodo("2026-03-31", fuso).toISOString()).toBe("2026-04-01T03:59:59.999Z");
    expect(inicioDoPeriodo("2026-11-01", fuso).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(fimDoPeriodo("2026-11-30", fuso).toISOString()).toBe("2026-12-01T04:59:59.999Z");
  });

  it("o fuso é o da organização", () => {
    expect(inicioDoPeriodo("2026-01-01", "America/Manaus").toISOString()).toBe(
      "2026-01-01T04:00:00.000Z",
    );
    expect(fimDoPeriodo("2025-12-31", "America/Manaus").toISOString()).toBe(
      "2026-01-01T03:59:59.999Z",
    );
  });
});
