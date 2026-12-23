import { describe, expect, it } from "vitest";
import {
  duplicarNo,
  faltasDaCondicao,
  gravarCondicao,
  lerCondicao,
  moverNo,
  moverPara,
  OPERADORES,
  pedeDias,
  pedeValor,
  trocarNo,
  type CampoDeCondicao,
  type Grupo,
  type TipoDeCampo,
} from "./condicaoCampos.js";

const VALOR: Record<TipoDeCampo, string | number | boolean> = {
  texto: "Saúde",
  numero: 3,
  dinheiro: 1850.5,
  percentual: 60,
  data: "2027-01-31",
  logico: false,
  lista: "v1",
};
const TIPOS = Object.keys(OPERADORES) as TipoDeCampo[];
const CAMPOS: CampoDeCondicao[] = TIPOS.map((tipo) => ({
  field: tipo,
  label: tipo,
  tipo,
  grupo: "G",
  artigo: "o",
  opcoes: [{ value: "v1", label: "Um" }],
}));
const clausula = (tipo: TipoDeCampo, op: string) =>
  pedeValor(op) ? { field: tipo, op, value: pedeDias(op) ? 7 : VALOR[tipo] } : { field: tipo, op };
const ida = (gravado: unknown) => gravarCondicao(lerCondicao(gravado, CAMPOS)!, CAMPOS);

describe("condição em blocos: abrir e gravar dá a mesma regra", () => {
  it.each(TIPOS.flatMap((tipo) => OPERADORES[tipo].map((o) => [tipo, o.value] as const)))(
    "%s %s",
    (tipo, op) => {
      expect(ida(clausula(tipo, op))).toEqual(clausula(tipo, op));
    },
  );

  const aninhada = {
    all: [
      clausula("lista", "eq"),
      { any: [clausula("texto", "contains"), { all: [clausula("percentual", "gte")] }] },
    ],
  };

  it("grupos aninhados, inclusive grupo de um item", () => {
    expect(ida(aninhada)).toEqual(aninhada);
    expect(ida({ any: [aninhada, clausula("data", "lt")] })).toEqual({
      any: [aninhada, clausula("data", "lt")],
    });
  });

  it("sem condição continua sem condição", () => {
    expect(ida(null)).toBeNull();
  });

  it("o que não cabe devolve null, sem reescrever", () => {
    for (const fora of [
      { field: "sumiu", op: "eq", value: "x" },
      { field: "logico", op: "contains", value: "x" },
      { field: "numero", op: "gt", value: "3" },
      { all: [] },
    ]) {
      expect(lerCondicao(fora, CAMPOS)).toBeNull();
    }
  });

  it("aponta o que falta em bloco incompleto e em grupo vazio", () => {
    const raiz = lerCondicao(aninhada, CAMPOS)!;
    const primeiro = raiz.filhos[0]!.id;
    const sem = trocarNo(raiz, primeiro, (no) => ({ ...no, value: "" }) as never);
    expect(faltasDaCondicao(sem, CAMPOS)).toEqual(["Escolha o valor."]);
    const grupo = raiz.filhos[1] as Grupo;
    const vazio = trocarNo(raiz, grupo.id, (g) => ({ ...(g as Grupo), filhos: [] }));
    expect(faltasDaCondicao(vazio, CAMPOS)).toEqual(["Ponha uma condição no grupo."]);
  });

  it("move por botões e por arrastar, duplica e remove", () => {
    const raiz = lerCondicao(aninhada, CAMPOS)!;
    const [a, g] = raiz.filhos as [Grupo["filhos"][number], Grupo];
    expect(gravarCondicao(moverNo(raiz, a.id, "descer")!, CAMPOS)).toEqual({
      all: [aninhada.all[1], aninhada.all[0]],
    });
    expect(moverNo(raiz, a.id, "subir")).toBeNull();
    const dentro = moverNo(raiz, a.id, "entrar")!;
    expect((dentro.filhos[0] as Grupo).filhos).toHaveLength(3);
    const fora = moverNo(dentro, a.id, "sair")!;
    expect(fora.filhos.map((f) => f.id)).toEqual([g.id, a.id]);
    expect(moverPara(raiz, a.id, g.filhos[0]!.id, false).filhos).toHaveLength(1);
    expect(moverPara(raiz, g.id, g.filhos[1]!.id)).toBe(raiz);
    expect(duplicarNo(raiz, g.id).filhos).toHaveLength(3);
    expect(trocarNo(raiz, g.id, () => null).filhos).toEqual([a]);
  });
});
