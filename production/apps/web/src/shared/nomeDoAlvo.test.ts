import { describe, expect, it, vi } from "vitest";

const { getLead, getOpportunity, getCompany } = vi.hoisted(() => ({
  getLead: vi.fn(),
  getOpportunity: vi.fn(),
  getCompany: vi.fn(),
}));
vi.mock("../api/leads.js", () => ({ getLead }));
vi.mock("../api/opportunities.js", () => ({ getOpportunity }));
vi.mock("../api/companies.js", () => ({ getCompany }));

const { chaveDoAlvo, resolverNomesDosAlvos, REGISTRO_REMOVIDO } = await import("./nomeDoAlvo.js");

/** K-CRM-D, D-2: o alvo da execução vira NOME; apagado vira "registro removido". */
describe("resolverNomesDosAlvos", () => {
  it("resolve nome por tipo, sem repetir leitura, e marca o removido", async () => {
    getCompany.mockResolvedValue({ name: "Acme Ltda" });
    getLead.mockResolvedValue({ contactName: null, channelHandle: "+55 11 99999-0000" });
    getOpportunity.mockRejectedValue(new Error("404"));
    const nomes = await resolverNomesDosAlvos([
      { targetType: "company", targetId: "c1" },
      { targetType: "company", targetId: "c1" },
      { targetType: "lead", targetId: "l1" },
      { targetType: "opportunity", targetId: "o1" },
      { targetType: null, targetId: null },
    ]);
    expect(nomes.get(chaveDoAlvo("company", "c1"))).toBe("Acme Ltda");
    expect(nomes.get(chaveDoAlvo("lead", "l1"))).toBe("+55 11 99999-0000");
    expect(nomes.get(chaveDoAlvo("opportunity", "o1"))).toBe(REGISTRO_REMOVIDO);
    expect(getCompany).toHaveBeenCalledTimes(1);
  });
});
