import { describe, expect, it } from "vitest";
import { formatValue } from "./CompanyEnrichmentCard.js";

/** K-CRM-D, D-7: valor sem forma conhecida não vaza JSON para a tela. */
describe("formatValue (enriquecimento)", () => {
  it("objeto desconhecido mostra só valores simples, nunca JSON", () => {
    const texto = formatValue("campoNovo", { foo: "bar", n: 3, nested: { x: 1 } });
    expect(texto).toBe("bar · 3");
    expect(texto).not.toMatch(/[{}"]/);
  });

  it("objeto sem valor simples vira traço; booleano vira Sim/Não", () => {
    expect(formatValue("campoNovo", { nested: { x: 1 } })).toBe("—");
    expect(formatValue("campoNovo", true)).toBe("Sim");
    expect(formatValue("campoNovo", false)).toBe("Não");
  });
});
