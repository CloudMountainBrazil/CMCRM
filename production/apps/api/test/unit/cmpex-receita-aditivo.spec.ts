import { describe, expect, it } from "vitest";
import { measureMetric } from "../../src/modules/analytics/target-measurement.js";

/**
 * CMPEX F7, K1-CRM-C (A1) — R5 02_ADITIVOS §8: aditivos +80.000 e −20.000 dão receita líquida +60.000;
 * a contagem de ganhos, o ticket médio e a taxa não se mexem. A receita consolidada/líquida do CMCRM
 * é a métrica `receita_ganha` (metas); nenhum outro painel soma o livro.
 */
const periodo = {
  ownerIds: null,
  periodStart: new Date("2026-01-01"),
  periodEnd: new Date("2026-12-31T23:59:59Z"),
};
const base = {
  closed: [
    {
      ownerUserId: "u1",
      stageType: "ganha",
      value: "1000000",
      currency: "BRL",
      closedAt: "2026-06-01",
      createdAt: "2026-05-01",
    },
  ],
  open: [],
  meetings: [],
  tasksCompleted: [],
  communications: [],
  responseHours: [],
};
const delta = (value: string) => ({
  ownerUserId: "u1",
  value,
  currency: "BRL",
  occurredAt: new Date("2026-12-12"),
});

describe("A1 — receita líquida do aditivo (R5 §8)", () => {
  const comAditivos = { ...base, addendumDeltas: [delta("80000.00"), delta("-20000.00")] };

  it("+80.000 e −20.000 somam +60.000 na receita líquida", () => {
    expect(measureMetric("receita_ganha", periodo, base)).toBe(1_000_000);
    expect(measureMetric("receita_ganha", periodo, comAditivos)).toBe(1_060_000);
  });

  it("contagem de ganhos e ticket médio ficam inalterados", () => {
    expect(measureMetric("negocios_ganhos", periodo, comAditivos)).toBe(1);
    expect(measureMetric("ticket_medio", periodo, comAditivos)).toBe(
      measureMetric("ticket_medio", periodo, base),
    );
  });

  it("delta de outro vendedor ou fora do período não entra", () => {
    const fora = {
      ...base,
      addendumDeltas: [
        { ...delta("80000.00"), ownerUserId: "u2" },
        { ...delta("5000.00"), occurredAt: new Date("2025-12-31") },
      ],
    };
    expect(measureMetric("receita_ganha", { ...periodo, ownerIds: ["u1"] }, fora)).toBe(1_000_000);
  });
});
