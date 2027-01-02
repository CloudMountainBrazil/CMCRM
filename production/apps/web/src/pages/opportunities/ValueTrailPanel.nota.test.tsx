import { describe, expect, it } from "vitest";
import { notaLegivel } from "./ValueTrailPanel.js";

describe("trilha de valor: nota da proposta do CMPCP", () => {
  it("'sent' é entrega ao CRM, nunca 'enviada ao cliente'", () => {
    expect(notaLegivel("proposta prop_abc123 v3 (sent)")).toBe("Proposta v3 (entregue pelo CMPCP)");
  });
});
