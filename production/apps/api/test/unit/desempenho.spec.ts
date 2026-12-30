import { describe, expect, it } from "vitest";
import {
  minutosUteis,
  resumir,
  type Expediente,
  type LinhaDeDesempenho,
} from "../../src/modules/tasks/desempenho.js";

const FUSO = "America/Sao_Paulo";
const semana: Expediente = Object.fromEntries(
  ["1", "2", "3", "4", "5"].map((d) => [d, { start: "09:00", end: "18:00" }]),
);
const sp = (iso: string) => new Date(`${iso}-03:00`);
const uteis = (de: string, ate: string, feriados = [] as { data: string; todoAno: boolean }[]) =>
  minutosUteis(sp(de), sp(ate), FUSO, semana, feriados);

describe("R4-3-004: horas úteis", () => {
  it("conta só o expediente, pulando noite e fim de semana", () => {
    // Sexta 17h até segunda 10h: uma hora na sexta e uma na segunda.
    expect(uteis("2026-09-04T17:00:00", "2026-09-07T10:00:00")).toBe(120);
  });

  it("pula feriado fixo (qualquer ano) e feriado de um ano só", () => {
    const fixo = [{ data: "2020-09-07", todoAno: true }];
    expect(uteis("2026-09-04T17:00:00", "2026-09-08T10:00:00", fixo)).toBe(120);
    const unico = [{ data: "2025-09-07", todoAno: false }];
    expect(uteis("2026-09-04T17:00:00", "2026-09-07T10:00:00", unico)).toBe(120);
  });

  it("resposta fora do expediente, no mesmo intervalo, é zero", () => {
    expect(uteis("2026-09-05T10:00:00", "2026-09-05T15:00:00")).toBe(0);
  });
});

describe("R4-3-004: resumo", () => {
  const linha = (
    vencimento: LinhaDeDesempenho["vencimento"],
    resposta: LinhaDeDesempenho["resposta"] = null,
  ): LinhaDeDesempenho => ({
    id: "t",
    titulo: "t",
    responsavelId: null,
    responsavel: null,
    cliente: null,
    prazo: null,
    vencimento,
    resposta,
  });

  it("dez vencimentos com sete pontuais, dois tardios e um aberto dão 30% e uma pendência", () => {
    const linhas = [
      ...Array.from({ length: 7 }, () => linha("no-prazo")),
      linha("com-atraso"),
      linha("com-atraso"),
      linha("em-atraso"),
    ];
    expect(resumir(linhas).atraso).toMatchObject({ base: 10, percentual: 30, emAtraso: 1 });
  });

  it("mediana só dos respondidos, pendentes à parte, e sem base não vira zero", () => {
    const r = resumir([60, 180, 600, null].map((m) => linha(null, { minutosUteis: m })));
    expect(r.resposta).toEqual({ respondidas: 3, pendentes: 1, medianaMinutosUteis: 180 });
    expect(r.atraso.percentual).toBeNull();
    expect(resumir([]).resposta.medianaMinutosUteis).toBeNull();
  });
});
