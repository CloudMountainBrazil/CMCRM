import { describe, expect, it } from "vitest";
import {
  computeLeadScore,
  LEAD_SCORE_WEIGHTS,
  type LeadScoreInput,
} from "../../src/modules/leads/lead-score.js";

/**
 * Pontuação de lead (decisão do dono, 13/10/2026) — função pura, mesmo molde de teste de
 * `assessAccountHealth`/`assessOpportunityRisk` (fase6-inteligencia-conta-e-analise.spec.ts).
 */

function input(overrides: Partial<LeadScoreInput> = {}): LeadScoreInput {
  return {
    origin: "manual",
    contactName: "Fulano",
    ownerUserId: "11111111-1111-1111-1111-111111111111",
    ambiguousMatches: null,
    ...overrides,
  };
}

describe("computeLeadScore — pontuação determinística do lead (decisão do dono, 13/10/2026)", () => {
  it("sem fator com peso não nulo, o score é a base neutra (50) e não inventa fator", () => {
    const verdict = computeLeadScore(input());
    expect(verdict.score).toBe(LEAD_SCORE_WEIGHTS.base);
    expect(verdict.severity).toBe("neutro");
    expect(verdict.factors).toHaveLength(0);
  });

  it("origem com peso medido soma ao score e aparece como fator", () => {
    const verdict = computeLeadScore(input({ origin: "formulario" }));
    expect(verdict.score).toBe(55);
    expect(verdict.factors).toEqual([
      { key: "origem_formulario", label: "Origem: formulario", weight: 5 },
    ]);
  });

  it("origem na ponta negativa medida subtrai do score", () => {
    const verdict = computeLeadScore(input({ origin: "importacao" }));
    expect(verdict.score).toBe(45);
    expect(verdict.factors[0]).toMatchObject({ key: "origem_importacao", weight: -5 });
  });

  it("origem sem peso destacado (meio da faixa medida) não gera fator", () => {
    const verdict = computeLeadScore(input({ origin: "whatsapp" }));
    expect(verdict.score).toBe(50);
    expect(verdict.factors).toHaveLength(0);
  });

  it("fatores declarados com peso ZERO (não medíveis nesta base) não aparecem na saída hoje", () => {
    const verdict = computeLeadScore(
      input({ contactName: null, ownerUserId: null, ambiguousMatches: ["match-1"] }),
    );
    expect(verdict.score).toBe(LEAD_SCORE_WEIGHTS.base);
    expect(verdict.factors).toHaveLength(0);
  });

  it("idade do lead não é parâmetro da função — peso 0 permanente, declarado só no objeto de pesos", () => {
    expect(LEAD_SCORE_WEIGHTS.age).toBe(0);
  });

  it("score nunca sai da faixa 0-100, mesmo na ponta mais extrema que a faixa medida de origem produz hoje", () => {
    const quente = computeLeadScore(input({ origin: "formulario" }));
    const frio = computeLeadScore(input({ origin: "importacao" }));
    expect(quente.score).toBeGreaterThanOrEqual(0);
    expect(quente.score).toBeLessThanOrEqual(100);
    expect(frio.score).toBeGreaterThanOrEqual(0);
    expect(frio.score).toBeLessThanOrEqual(100);
  });

  it("S-CRM-06: 'quente' é alcançável — o máximo real (55) cumpre o corte; origem destacada vira quente", () => {
    const quente = computeLeadScore(input({ origin: "formulario" }));
    expect(quente.score).toBe(55);
    expect(quente.severity).toBe("quente");
    expect(computeLeadScore(input({ origin: "evento" })).severity).toBe("quente");
    expect(computeLeadScore(input({ origin: "api" })).severity).toBe("quente");
    expect(computeLeadScore(input({ origin: "manual" })).severity).toBe("neutro");
    expect(computeLeadScore(input({ origin: "importacao" })).severity).toBe("frio");
  });

  it("CRM-L7: as três classes são alcançáveis por origem real — frio (importacao), neutro (manual), quente (formulario)", () => {
    const porOrigem = (origin: string) => computeLeadScore(input({ origin })).severity;
    expect(porOrigem("importacao")).toBe("frio");
    for (const o of ["manual", "whatsapp", "indicacao", "integracao", "email", "desconhecida"]) {
      expect(porOrigem(o)).toBe("neutro");
    }
    for (const o of ["formulario", "evento", "api"]) expect(porOrigem(o)).toBe("quente");
    const alcancadas = new Set(Object.keys(LEAD_SCORE_WEIGHTS.byOrigin).map((o) => porOrigem(o)));
    expect([...alcancadas].sort()).toEqual(["frio", "neutro", "quente"]);
  });
});
