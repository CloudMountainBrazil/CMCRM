import { describe, expect, it } from "vitest";
import { chaveDoNome } from "db";
import { ajustarAoCatalogo } from "../../../../infra/temporal/src/documents/opportunity-enrichment.js";

describe("vertical: nome comparável e saída da IA", () => {
  it("compara sem acento, caixa e espaços sobrando (regra do contrato com o CMPCP)", () => {
    expect(chaveDoNome("  Saúde   PÚBLICA ")).toBe("saude publica");
  });

  it("escreve o nome como está no cadastro e descarta subvertical de outra vertical", () => {
    const catalogo = [{ name: "Saúde", subverticals: ["Hospitais"] }];
    expect(ajustarAoCatalogo("saude", "hospitais", catalogo)).toEqual({
      vertical: "Saúde",
      subvertical: "Hospitais",
    });
    expect(ajustarAoCatalogo("saude", "Lojas", catalogo)).toEqual({ vertical: "Saúde" });
    expect(ajustarAoCatalogo("Agro", "Grãos", catalogo)).toEqual({ vertical: "Agro" });
  });
});
