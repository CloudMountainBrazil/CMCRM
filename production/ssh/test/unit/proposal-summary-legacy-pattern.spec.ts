import { describe, expect, it } from "vitest";
import {
  buildLatestProposalSummary,
  buildPresalesProposalSummary,
  PADRAO_RESUMO_CRU_DO_PRESALES,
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

describe("resumo da proposta do Pre-Sales", () => {
  const cru = "Proposta v1 • Enviada • BRL 2400.80 • Pre-Sales";

  it("o formato cru é reconhecido, com a versão capturada", () => {
    expect(PADRAO_RESUMO_CRU_DO_PRESALES.exec(cru)?.[1]).toBe("1");
  });

  it("a integração grava pelo formatador do CRM + origem, e isso não casa mais com o cru", () => {
    const novo = buildPresalesProposalSummary(1, "rascunho", "BRL", 2400.8);
    expect(novo).toBe(`${buildLatestProposalSummary(1, "rascunho", "BRL", 2400.8)} • Pre-Sales`);
    expect(novo).toBe(`Proposta v1 • Rascunho • R$${NBSP}2.400,80 • Pre-Sales`);
    expect(PADRAO_RESUMO_CRU_DO_PRESALES.test(novo)).toBe(false);
    expect(PADRAO_RESUMO_MOEDA_DUPLICADA.test(novo)).toBe(false);
  });

  it("CRM-ENT: a proposta entregue (enviada) diz 'Entregue pelo Pre-Sales', na moeda certa", () => {
    expect(buildPresalesProposalSummary(1, "enviada", "BRL", 2400.8)).toBe(
      `Proposta v1 • Entregue pelo Pre-Sales • R$${NBSP}2.400,80`,
    );
    expect(buildPresalesProposalSummary(2, "enviada", "USD", 1000)).toBe(
      `Proposta v2 • Entregue pelo Pre-Sales • US$${NBSP}1.000,00`,
    );
    // a proposta do CRM continua "Enviada": o rótulo novo é só do Pre-Sales
    expect(buildLatestProposalSummary(1, "enviada", "BRL", 2400.8)).toBe(
      `Proposta v1 • Enviada • R$${NBSP}2.400,80`,
    );
  });

  it("o padrão cru não casa resumo de proposta do CRM", () => {
    expect(PADRAO_RESUMO_CRU_DO_PRESALES.test(`Proposta v3 • Rascunho • R$${NBSP}2.400,80`)).toBe(
      false,
    );
  });
});
