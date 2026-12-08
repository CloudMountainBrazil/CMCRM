import { describe, expect, it } from "vitest";
import { nomeDeQuemAprovouAEtapa } from "../../src/modules/proposals/proposals.service.js";

/** CRM-FINAL1 D3: o nome de quem aprovou cada etapa (campo opcional do evento). */
describe("nomeDeQuemAprovouAEtapa", () => {
  it("usa details.approver_name quando o Pre-Sales o declara (vale mais que o ator)", () => {
    expect(nomeDeQuemAprovouAEtapa({ step: 1, approver_name: " Mariana Costa " }, "Sistema")).toBe(
      "Mariana Costa",
    );
  });
  it("sem o campo, cai no ator do evento", () => {
    expect(nomeDeQuemAprovouAEtapa({ step: 1 }, "Carlos Lima")).toBe("Carlos Lima");
  });
  it("sem campo e sem ator, null (a tela mostra a etapa sem nome)", () => {
    expect(nomeDeQuemAprovouAEtapa({ step: 2 }, null)).toBeNull();
    expect(nomeDeQuemAprovouAEtapa(null, null)).toBeNull();
    expect(nomeDeQuemAprovouAEtapa({ approver_name: "   " }, "  ")).toBeNull();
  });
});
