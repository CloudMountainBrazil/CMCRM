import { describe, expect, it } from "vitest";
import { avisoDoNumero, escreverNumero, lerInteiro, lerNumero } from "./numero.js";

describe("campos inteiros, texto de edição e aviso", () => {
  it("inteiro nunca arredonda nem junta dígitos", () => {
    expect(lerInteiro("1.000")).toBe(1000);
    expect(lerInteiro("0,5")).toBeNaN();
    expect(avisoDoNumero("0,5", true)).toContain("inteiro");
    expect(avisoDoNumero("1,2,3")).toContain("inválido");
    expect(avisoDoNumero("")).toBeNull();
  });

  it("três casas voltam ao campo com vírgula, sem virar milhar", () => {
    expect(lerNumero(escreverNumero(2.375))).toBe(2.375);
  });
});

describe("lerNumero — valor digitado em pt-BR", () => {
  it.each([
    ["1.234,56", 1234.56],
    ["R$ 1.234.567,89", 1234567.89],
    ["1.500", 1500],
    ["1234,56", 1234.56],
    ["1234.56", 1234.56],
    ["1.00", 1],
    ["0,5", 0.5],
    ["", 0],
  ])("%s → %d", (texto, esperado) => {
    expect(lerNumero(texto)).toBe(esperado);
  });

  it.each(["abc", "1,2,3", "12.34,5", "1.234.56"])("recusa %s", (texto) => {
    expect(lerNumero(texto)).toBeNaN();
  });
});
