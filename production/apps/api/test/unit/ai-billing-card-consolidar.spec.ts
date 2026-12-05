import { describe, expect, it } from "vitest";
import { consolidarCustos } from "../../src/modules/billing/ai-billing-card.service.js";

/**
 * INT-008 / B-F4-001 (QA F4, 11/11/2026): o card somava as MESMAS chamadas duas vezes — o faturado
 * do CMSaaS e as execuções `pricing_source = 'proxy'` (cujo `cost_usd` é o `billed_cost_usd`) como
 * "estimado de chave própria". Revertendo `consolidarCustos` para somar todas as linhas, o
 * primeiro caso volta a dar 1,5106 em vez de 0,5695.
 */
describe("consolidarCustos", () => {
  it("proxy é custo faturado: não entra de novo como chave própria (caso medido na demo)", () => {
    const r = consolidarCustos(
      [{ pricingSource: "proxy", isSystem: false, runCount: 18, costUsd: 0.941141 }],
      0.5695,
    );
    expect(r.ownKeyEstimated.totalCostUsd).toBe(0);
    expect(r.ownKeyEstimated.runCount).toBe(0);
    expect(r.viaPlatformProxy).toEqual({ runCount: 18, costUsd: 0.941141 });
    expect(r.totalCostUsd).toBeCloseTo(0.5695, 6);
  });

  it("duas origens: total = faturado + só as execuções com credencial própria", () => {
    const r = consolidarCustos(
      [
        { pricingSource: "proxy", isSystem: false, runCount: 3, costUsd: 0.3 },
        { pricingSource: "catalog", isSystem: false, runCount: 2, costUsd: 0.1 },
        { pricingSource: "fallback", isSystem: true, runCount: 1, costUsd: 0.05 },
      ],
      0.4,
    );
    expect(r.ownKeyEstimated).toEqual({
      totalCostUsd: expect.closeTo(0.15, 6),
      agentCostUsd: 0.1,
      systemCostUsd: 0.05,
      runCount: 3,
      fallbackPricedCostUsd: 0.05,
    });
    expect(r.viaPlatformProxy.runCount).toBe(3);
    expect(r.totalCostUsd).toBeCloseTo(0.55, 6);
    // Base do delta mensal: tudo o que `ai_runs` registrou, das duas origens.
    expect(r.allRunsCostUsd).toBeCloseTo(0.45, 6);
  });

  it("sem heartbeat (faturado null) e execução anterior à Fase 2 (pricing_source null) conta como chave própria", () => {
    const r = consolidarCustos(
      [{ pricingSource: null, isSystem: false, runCount: 1, costUsd: 0.2 }],
      null,
    );
    expect(r.ownKeyEstimated.runCount).toBe(1);
    expect(r.totalCostUsd).toBeCloseTo(0.2, 6);
  });

  it("IAcache (D17): offline não é chave própria nem entra duas vezes — só o pendente de envio soma ao total", () => {
    const r = consolidarCustos(
      [
        { pricingSource: "proxy", isSystem: false, runCount: 2, costUsd: 1 },
        { pricingSource: "offline", isSystem: false, runCount: 3, costUsd: 0.6 },
      ],
      1,
      0.25, // 0,25 ainda no outbox; os outros 0,35 já aceitos e portanto já dentro do faturado (1)
    );
    expect(r.ownKeyEstimated.totalCostUsd).toBe(0);
    expect(r.viaOffline).toEqual({ runCount: 3, costUsd: 0.6, pendenteDeEnvioUsd: 0.25 });
    expect(r.totalCostUsd).toBeCloseTo(1.25, 6);
  });
});
