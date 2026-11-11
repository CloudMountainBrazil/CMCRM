import { describe, expect, it } from "vitest";
import { reconcileWithBilled, resolveBudgetPeriod } from "../src/ai-budget.js";

/**
 * Contrato f4-cmcrm-r6f — o período do orçamento de IA é o CICLO de cobrança do CMSaaS.
 * Provas puras (sem banco): a janela e a regra de correção do heartbeat. As provas contra o
 * banco (execuções do ciclo anterior não contam, virada zera, sistema:* soma, heartbeat) estão
 * em apps/api/test/integration/ai-budget-cycle.spec.ts.
 */
const iso = (s: string) => new Date(s);

describe("resolveBudgetPeriod", () => {
  it("sem ciclo conhecido cai para o mês civil UTC (fallback declarado)", () => {
    const p = resolveBudgetPeriod(null, iso("2026-11-11T12:00:00Z"));
    expect(p).toMatchObject({ key: "2026-11", source: "mes-civil" });
    expect(p.start.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(p.previousStart.toISOString()).toBe("2026-10-01T00:00:00.000Z");
  });

  it("cycle_start inválido também cai para o mês civil", () => {
    expect(resolveBudgetPeriod({ cycle_start: "lixo" }, iso("2026-11-11T12:00:00Z")).source).toBe(
      "mes-civil",
    );
  });

  it("com ciclo 10→10, o período começa no cycle_start e o anterior um mês antes", () => {
    const p = resolveBudgetPeriod(
      { cycle_start: "2026-10-10T00:00:00.000Z", next_due_date: "2026-11-10T00:00:00.000Z" },
      iso("2026-11-09T23:00:00Z"),
    );
    expect(p).toMatchObject({ key: "2026-10-10", source: "ciclo" });
    expect(p.previousStart.toISOString()).toBe("2026-09-10T00:00:00.000Z");
  });

  it("passado o next_due_date a virada é projetada sem esperar o heartbeat (ciclo anterior não conta)", () => {
    const cycle = {
      cycle_start: "2026-10-10T00:00:00.000Z",
      next_due_date: "2026-11-10T00:00:00.000Z",
    };
    const p = resolveBudgetPeriod(cycle, iso("2026-11-10T00:05:00Z"));
    expect(p.key).toBe("2026-11-10");
    expect(p.previousStart.toISOString()).toBe("2026-10-10T00:00:00.000Z");
  });

  it("o mês civil NÃO vira o ciclo: dia 1º de novembro ainda está no ciclo de 10/10", () => {
    const cycle = {
      cycle_start: "2026-10-10T00:00:00.000Z",
      next_due_date: "2026-11-10T00:00:00.000Z",
    };
    expect(resolveBudgetPeriod(cycle, iso("2026-11-01T00:00:01Z")).key).toBe("2026-10-10");
  });

  it("dia-âncora 31 não deriva nos meses curtos", () => {
    const cycle = {
      cycle_start: "2026-01-31T00:00:00.000Z",
      next_due_date: "2026-02-28T00:00:00.000Z",
    };
    const p = resolveBudgetPeriod(cycle, iso("2026-03-31T00:00:00Z"));
    expect(p.key).toBe("2026-03-28");
  });
});

describe("reconcileWithBilled — regra do heartbeat", () => {
  it("corrige para CIMA sempre, mesmo com execução posterior", () => {
    expect(
      reconcileWithBilled({ current: 0.1, billed: 0.3, runAfterBilledInstant: true }),
    ).toBeCloseTo(0.3, 9);
    expect(
      reconcileWithBilled({ current: 0.1, billed: 0.3, runAfterBilledInstant: false }),
    ).toBeCloseTo(0.3, 9);
  });

  it("para BAIXO só se não houver execução posterior ao instante do faturado", () => {
    expect(
      reconcileWithBilled({ current: 0.5, billed: 0.2, runAfterBilledInstant: false }),
    ).toBeCloseTo(0.2, 9);
    expect(
      reconcileWithBilled({ current: 0.5, billed: 0.2, runAfterBilledInstant: true }),
    ).toBeCloseTo(0.5, 9);
  });

  it("faturado inválido não mexe no acumulador", () => {
    expect(
      reconcileWithBilled({ current: 0.5, billed: Number.NaN, runAfterBilledInstant: false }),
    ).toBeCloseTo(0.5, 9);
    expect(
      reconcileWithBilled({ current: 0.5, billed: -1, runAfterBilledInstant: false }),
    ).toBeCloseTo(0.5, 9);
  });
});
