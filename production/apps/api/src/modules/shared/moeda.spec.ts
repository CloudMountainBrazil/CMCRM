import { describe, expect, it } from "vitest";
import { buildPipelineFunnel } from "../pipelines/pipeline-funnel.util.js";
import { somaNaMoedaBase, totaisPorMoeda, valorNaMoedaBase } from "./moeda.js";

// CRM-FINAL4: sem câmbio no produto, nenhuma soma mistura moedas.
const carteira = [
  { value: "50000", currency: "BRL", stageId: "a" },
  { value: "1800", currency: "USD", stageId: "a" },
  { value: 200, currency: null, stageId: "a" },
];

describe("moeda (CRM-FINAL4)", () => {
  it("totaisPorMoeda separa cada moeda e não as soma", () => {
    expect(totaisPorMoeda(carteira)).toEqual({ BRL: 50200, USD: 1800 });
  });

  it("somaNaMoedaBase soma só BRL (a linha sem moeda é BRL) e ignora USD", () => {
    expect(somaNaMoedaBase(carteira)).toBe(50200);
    expect(valorNaMoedaBase({ value: "1800", currency: "usd" })).toBe(0);
  });

  it("o funil da etapa traz o valor por moeda e o numérico só em BRL", () => {
    const [etapa] = buildPipelineFunnel(carteira, [
      { id: "a", key: "a", name: "A", order: 1, type: "aberta" },
    ]);
    expect(etapa?.value).toBe(50200);
    expect(etapa?.valueByCurrency).toEqual({ BRL: 50200, USD: 1800 });
  });
});
