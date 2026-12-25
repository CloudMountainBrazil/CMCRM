import { describe, expect, it } from "vitest";
import { situacaoDoPrazo } from "../src/task-due.js";

const BR = "America/Sao_Paulo";
/** O que a tela grava para uma data: meio-dia de Brasília. */
const data = (dia: string) => `${dia}T15:00:00.000Z`;
/** Instante escrito na hora de Brasília. */
const br = (texto: string) => new Date(`${texto}-03:00`);

describe("situacaoDoPrazo", () => {
  const hoje = data("2026-12-25");

  it("data de hoje não atrasa, nem depois do meio-dia nem às 23h59", () => {
    for (const hora of ["00:00:00", "12:00:01", "19:00:00", "23:59:59"]) {
      expect(situacaoDoPrazo(hoje, BR, br(`2026-12-25T${hora}`))).toEqual({
        atrasada: false,
        venceHoje: true,
      });
    }
  });

  it("vira atrasada à meia-noite do fuso da empresa", () => {
    expect(situacaoDoPrazo(hoje, BR, br("2026-12-26T00:00:00")).atrasada).toBe(true);
  });

  it("ontem está atrasada e amanhã não é de hoje", () => {
    const agora = br("2026-12-25T10:00:00");
    expect(situacaoDoPrazo(data("2026-12-24"), BR, agora).atrasada).toBe(true);
    expect(situacaoDoPrazo(data("2026-12-26"), BR, agora)).toEqual({
      atrasada: false,
      venceHoje: false,
    });
  });

  it("com hora vence na hora", () => {
    const agora = br("2026-12-25T10:00:00");
    expect(situacaoDoPrazo(br("2026-12-25T09:59:00"), BR, agora).atrasada).toBe(true);
    expect(situacaoDoPrazo(br("2026-12-25T10:01:00"), BR, agora)).toEqual({
      atrasada: false,
      venceHoje: true,
    });
  });

  it("servidor em UTC: 22h de Brasília ainda é o mesmo dia", () => {
    const agora = new Date("2026-12-26T01:00:00.000Z");
    expect(situacaoDoPrazo(hoje, BR, agora).venceHoje).toBe(true);
    expect(situacaoDoPrazo(hoje, null, agora).venceHoje).toBe(true);
  });

  it("usa o fuso da empresa para o fim do dia", () => {
    const agora = new Date("2026-12-26T01:00:00.000Z");
    expect(situacaoDoPrazo(hoje, "UTC", agora).atrasada).toBe(true);
    expect(situacaoDoPrazo(hoje, "America/Manaus", new Date("2026-12-26T03:30:00Z")).atrasada).toBe(
      false,
    );
  });
});
