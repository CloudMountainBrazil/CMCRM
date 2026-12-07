import { describe, expect, it } from "vitest";
import { condicaoEmFrase, textoDeCondicaoEmFrase } from "./condicao.js";

const rotulo = (campo: string) => (campo === "status" ? "Status" : "Valor");

/** K-CRM-D, D-9: a condição da automação é lida em frase; o JSON gravado não muda. */
describe("condição de automação em frase", () => {
  it("cláusula simples", () => {
    expect(condicaoEmFrase({ field: "status", op: "eq", value: "ativo" }, rotulo)).toBe(
      "Status é igual a “ativo”",
    );
  });

  it("all/any combinam", () => {
    const frase = condicaoEmFrase(
      {
        all: [
          { field: "status", op: "eq", value: "ativo" },
          {
            any: [
              { field: "value", op: "gt", value: 1000 },
              { field: "value", op: "is_null" },
            ],
          },
        ],
      },
      rotulo,
    );
    expect(frase).toBe(
      "(Status é igual a “ativo” e (Valor é maior que “1000” ou Valor está vazio))",
    );
  });

  it("formato desconhecido ou texto inválido não vira frase", () => {
    expect(condicaoEmFrase({ foo: 1 }, rotulo)).toBeNull();
    expect(textoDeCondicaoEmFrase("", rotulo)).toBeNull();
    expect(textoDeCondicaoEmFrase("{ruim", rotulo)).toBeUndefined();
    expect(textoDeCondicaoEmFrase('{"field":"status","op":"neq","value":"x"}', rotulo)).toBe(
      "Status é diferente de “x”",
    );
  });
});
