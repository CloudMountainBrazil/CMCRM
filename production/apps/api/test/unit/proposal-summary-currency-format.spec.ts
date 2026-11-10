import { describe, expect, it } from "vitest";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";

/**
 * CMCRM-048 (QA F2, 08/11/2026, resto da U-CRMB-03): `buildLatestProposalSummary` montava
 * `${currency} ${totalValue.toFixed(2)}` cru ("BRL 2400.80").
 *
 * CMCRM-F4-006 (QA F4, 10/11/2026): o conserto da F2 formatou o número mas manteve o
 * código ISO como prefixo do símbolo que o próprio `Intl` já grava — "BRL R$ 2.400,80",
 * moeda duplicada. Também travava `currency: "BRL"` no `Intl` mesmo quando o parâmetro
 * `currency` fosse outro (uma proposta "USD" exibiria "USD R$ ..."). Agora o `Intl` usa o
 * `currency` real e o código ISO não aparece mais solto na string.
 *
 * As asserções comparam contra `Intl` de verdade (`moeda(...)`), não contra um literal com
 * o valor colado — o próprio `Intl` grava um espaço NÃO separável (U+00A0) entre o símbolo e
 * o número, invisível no editor; um literal digitado à mão usa espaço comum e nunca bate.
 *
 * Teste puro — não usa banco: `buildLatestProposalSummary` é privado e não toca nenhuma das
 * dependências do construtor, por isso elas entram como `null as never`.
 */
function buildSummary(version: number, status: string, currency: string, totalValue: number) {
  const service = new ProposalsService(null as never, null as never, null as never, null as never);
  return (
    service as unknown as {
      buildLatestProposalSummary(v: number, s: string, c: string, t: number): string;
    }
  ).buildLatestProposalSummary(version, status, currency, totalValue);
}

function moeda(value: number, currency: string): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency });
}

describe("ProposalsService.buildLatestProposalSummary — formatação BRL real (CMCRM-048, CMCRM-F4-006)", () => {
  it("formata totalValue como R$ pt-BR, não mais toFixed(2) cru, sem moeda duplicada", () => {
    const resumo = buildSummary(3, "rascunho", "BRL", 2400.8);
    expect(resumo).toBe(`Proposta v3 • Rascunho • ${moeda(2400.8, "BRL")}`);
    expect(resumo).not.toContain("2400.80");
    expect(resumo).not.toContain("BRL R$");
  });

  it("separador de milhar real em valor alto", () => {
    const resumo = buildSummary(1, "enviada", "BRL", 125000);
    expect(resumo).toBe(`Proposta v1 • Enviada • ${moeda(125000, "BRL")}`);
  });

  it("status desconhecido cai no próprio texto do status (fallback já existente, inalterado)", () => {
    const resumo = buildSummary(2, "qualquer_coisa", "BRL", 10);
    expect(resumo).toBe(`Proposta v2 • qualquer_coisa • ${moeda(10, "BRL")}`);
  });

  it("moeda não-BRL usa o símbolo real, não o R$ fixo de antes", () => {
    const resumo = buildSummary(1, "enviada", "USD", 1500);
    expect(resumo).toBe(`Proposta v1 • Enviada • ${moeda(1500, "USD")}`);
    expect(resumo).not.toContain("USD R$");
    expect(resumo).not.toContain("R$");
  });
});
