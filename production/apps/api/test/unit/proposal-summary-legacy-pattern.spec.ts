import { describe, expect, it } from "vitest";
import {
  buildLatestProposalSummary,
  PADRAO_RESUMO_MOEDA_DUPLICADA,
} from "../../src/modules/proposals/proposal-summary.js";

/**
 * CMCRM-F4-006, parte de dados: `scripts/refazer-resumo-de-proposta.ts` só toca o que casa com
 * `PADRAO_RESUMO_MOEDA_DUPLICADA`. O padrão tem de pegar o texto antigo (com o U+00A0 que o Intl
 * grava) e NUNCA o texto novo — é isso que torna o script idempotente.
 */
const NBSP = "\u00a0";

describe("PADRAO_RESUMO_MOEDA_DUPLICADA", () => {
  it("casa o resumo antigo, com NBSP do Intl, e captura a versão", () => {
    const antigo = `Proposta v3 • Rascunho • BRL R$${NBSP}2.400,80`;
    expect(PADRAO_RESUMO_MOEDA_DUPLICADA.exec(antigo)?.[1]).toBe("3");
  });

  it("não casa o resumo que a função atual produz (idempotência)", () => {
    for (const [status, moeda] of [
      ["rascunho", "BRL"],
      ["aguardando_aprovacao", "BRL"],
      ["enviada", "USD"],
      ["aceita", "EUR"],
    ] as const) {
      expect(
        PADRAO_RESUMO_MOEDA_DUPLICADA.test(buildLatestProposalSummary(12, status, moeda, 2400.8)),
      ).toBe(false);
    }
  });

  it("não casa o resumo de proposta do Pre-Sales (formato próprio)", () => {
    expect(
      PADRAO_RESUMO_MOEDA_DUPLICADA.test("Proposta v1 • Enviada • BRL 2400.80 • Pre-Sales"),
    ).toBe(false);
  });

  it("refazer um resumo antigo pela função atual remove só a duplicação", () => {
    const antigo = `Proposta v3 • Rascunho • BRL R$${NBSP}2.400,80`;
    const novo = buildLatestProposalSummary(3, "rascunho", "BRL", 2400.8);
    expect(novo).toBe(`Proposta v3 • Rascunho • R$${NBSP}2.400,80`);
    expect(PADRAO_RESUMO_MOEDA_DUPLICADA.test(antigo)).toBe(true);
    expect(PADRAO_RESUMO_MOEDA_DUPLICADA.test(novo)).toBe(false);
  });
});
