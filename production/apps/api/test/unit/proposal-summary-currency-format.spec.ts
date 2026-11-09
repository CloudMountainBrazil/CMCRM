import { describe, expect, it } from "vitest";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";

/**
 * CMCRM-048 (QA F2, 08/11/2026, resto da U-CRMB-03): `buildLatestProposalSummary` montava
 * `${currency} ${totalValue.toFixed(2)}` cru ("BRL 2400.80"). Teste puro — não usa banco:
 * `buildLatestProposalSummary` é privado e não toca nenhuma das dependências do construtor,
 * por isso elas entram como `null as never`.
 */
function buildSummary(version: number, status: string, currency: string, totalValue: number) {
  const service = new ProposalsService(null as never, null as never, null as never, null as never);
  return (
    service as unknown as {
      buildLatestProposalSummary(v: number, s: string, c: string, t: number): string;
    }
  ).buildLatestProposalSummary(version, status, currency, totalValue);
}

describe("ProposalsService.buildLatestProposalSummary — formatação BRL real (CMCRM-048)", () => {
  it("formata totalValue como R$ pt-BR, não mais toFixed(2) cru", () => {
    const resumo = buildSummary(3, "rascunho", "BRL", 2400.8);
    expect(resumo).toBe("Proposta v3 • Rascunho • BRL R$ 2.400,80");
    expect(resumo).not.toContain("2400.80");
  });

  it("separador de milhar real em valor alto", () => {
    const resumo = buildSummary(1, "enviada", "BRL", 125000);
    expect(resumo).toBe("Proposta v1 • Enviada • BRL R$ 125.000,00");
  });

  it("status desconhecido cai no próprio texto do status (fallback já existente, inalterado)", () => {
    const resumo = buildSummary(2, "qualquer_coisa", "BRL", 10);
    expect(resumo).toBe("Proposta v2 • qualquer_coisa • BRL R$ 10,00");
  });
});
