import { describe, expect, it } from "vitest";
import { condicaoEmFrase } from "./condicao.js";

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

  it("formato desconhecido não vira frase; valor de lista sai pelo nome", () => {
    expect(condicaoEmFrase({ foo: 1 }, rotulo)).toBeNull();
    expect(
      condicaoEmFrase({ field: "status", op: "neq", value: "id-1" }, rotulo, () => "Ana"),
    ).toBe("Status é diferente de “Ana”");
  });
});
