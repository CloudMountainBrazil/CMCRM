import { describe, expect, it } from "vitest";
import { camposParaCondicao, condicaoParaCampos, type CampoDeCondicao } from "./condicaoCampos.js";

const campos: CampoDeCondicao[] = [
  { field: "name", label: "Nome", tipo: "texto" },
  { field: "probability", label: "Probabilidade", tipo: "numero" },
  { field: "is_strategic", label: "Conta estratégica", tipo: "logico" },
];

describe("condição em campos", () => {
  it.each([
    { field: "name", op: "contains", value: "Rede" },
    {
      all: [
        { field: "probability", op: "gte", value: 60 },
        { field: "name", op: "is_not_null" },
      ],
    },
    {
      any: [
        { field: "is_strategic", op: "eq", value: true },
        { field: "probability", op: "lt", value: 10 },
      ],
    },
  ])("vai aos campos e volta igual: %o", (condicao) => {
    expect(camposParaCondicao(condicaoParaCampos(condicao, campos)!)).toEqual(condicao);
  });

  it.each([
    { all: [{ any: [{ field: "name", op: "eq", value: "a" }] }] },
    { field: "desconhecido", op: "eq", value: "a" },
    { field: "name", op: "gt", value: "a" },
    { field: "probability", op: "eq", value: "60" },
    { all: [] },
  ])("não cabe nos campos, então não é reescrita: %o", (condicao) => {
    expect(condicaoParaCampos(condicao, campos)).toBeNull();
  });

  it("sem linha não há condição; linha incompleta explica o que falta", () => {
    expect(camposParaCondicao({ combinador: "all", linhas: [] })).toBeNull();
    const linha = { field: "probability", op: "eq", value: "muito", tipo: "numero" as const };
    expect(() => camposParaCondicao({ combinador: "all", linhas: [linha] })).toThrow("número");
    expect(() =>
      camposParaCondicao({ combinador: "all", linhas: [{ ...linha, value: " " }] }),
    ).toThrow("Preencha o valor da condição 1.");
  });
});
