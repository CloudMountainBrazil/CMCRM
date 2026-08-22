import { describe, expect, it } from "vitest";
import {
  computeContactMap,
  type ContactMapMessageLike,
} from "../../src/modules/communications/contact-map.js";

/** Atalho: as mensagens de uma thread já na ordem que o SELECT devolve. */
function thread(
  id: string,
  ...eventos: Array<[direction: string, iso: string]>
): ContactMapMessageLike[] {
  return eventos.map(([direction, iso]) => ({ communicationId: id, direction, sentAt: iso }));
}

describe("computeContactMap", () => {
  it("sem mensagem nenhuma devolve grade vazia, não erro", () => {
    const r = computeContactMap([], "America/Sao_Paulo");
    expect(r.total).toBe(0);
    expect(r.cells).toEqual([]);
    expect(r.peak).toBeNull();
  });

  it("inbound sem outbound antes NÃO é resposta", () => {
    // Cliente que nos procurou do nada: é primeiro contato, não resposta a nada nosso.
    const r = computeContactMap(
      thread("c1", ["inbound", "2026-08-18T14:00:00Z"], ["inbound", "2026-08-18T15:00:00Z"]),
      "UTC",
    );
    expect(r.total).toBe(0);
  });

  it("conta a primeira resposta depois de cada mensagem nossa", () => {
    const r = computeContactMap(
      thread(
        "c1",
        ["outbound", "2026-08-17T09:00:00Z"],
        ["inbound", "2026-08-17T10:00:00Z"],
        // Duas seguidas do cliente: ele respondeu UMA vez, não duas.
        ["inbound", "2026-08-17T10:30:00Z"],
        ["outbound", "2026-08-17T11:00:00Z"],
        ["inbound", "2026-08-17T12:00:00Z"],
      ),
      "UTC",
    );
    expect(r.total).toBe(2);
    expect(r.cells).toEqual([
      { weekday: 1, hour: 10, count: 1 },
      { weekday: 1, hour: 12, count: 1 },
    ]);
  });

  it("a thread seguinte não herda o outbound pendente da anterior", () => {
    const r = computeContactMap(
      [
        ...thread("c1", ["outbound", "2026-08-17T09:00:00Z"]),
        // c2 começa com inbound: sem nada nosso antes DENTRO dela, não é resposta.
        ...thread("c2", ["inbound", "2026-08-17T10:00:00Z"]),
      ],
      "UTC",
    );
    expect(r.total).toBe(0);
  });

  /**
   * ⚠ O teste que existe justamente porque o resto do sistema bucketiza em UTC. Se alguém
   * uniformizar este cálculo com o `dayKey` de `trend-window.ts`, é aqui que quebra.
   */
  it("apura dia e hora no fuso da organização, não em UTC", () => {
    // 2026-08-18T02:00:00Z é terça 02h em UTC e segunda 23h em São Paulo (UTC-3):
    // muda a hora E o dia da semana.
    const mensagens = thread(
      "c1",
      ["outbound", "2026-08-18T01:00:00Z"],
      ["inbound", "2026-08-18T02:00:00Z"],
    );

    const emUtc = computeContactMap(mensagens, "UTC");
    expect(emUtc.cells).toEqual([{ weekday: 2, hour: 2, count: 1 }]);

    const emSaoPaulo = computeContactMap(mensagens, "America/Sao_Paulo");
    expect(emSaoPaulo.cells).toEqual([{ weekday: 1, hour: 23, count: 1 }]);
    expect(emSaoPaulo.timezone).toBe("America/Sao_Paulo");
  });

  it("meia-noite é a hora 0, nunca 24", () => {
    const r = computeContactMap(
      thread("c1", ["outbound", "2026-08-16T23:00:00Z"], ["inbound", "2026-08-17T00:30:00Z"]),
      "UTC",
    );
    expect(r.cells).toEqual([{ weekday: 1, hour: 0, count: 1 }]);
  });

  it("fuso desconhecido cai para UTC e DIZ que caiu", () => {
    const r = computeContactMap(
      thread("c1", ["outbound", "2026-08-18T01:00:00Z"], ["inbound", "2026-08-18T02:00:00Z"]),
      "Marte/Olympus_Mons",
    );
    expect(r.timezone).toBe("UTC");
    expect(r.cells).toEqual([{ weekday: 2, hour: 2, count: 1 }]);
  });

  it("o pico é a célula mais cheia, e o empate resolve pela mais cedo na semana", () => {
    const r = computeContactMap(
      [
        ...thread(
          "c1",
          ["outbound", "2026-08-18T09:00:00Z"],
          ["inbound", "2026-08-18T10:00:00Z"],
          ["outbound", "2026-08-25T09:00:00Z"],
          ["inbound", "2026-08-25T10:00:00Z"],
        ),
        // Mesma contagem (2), porém mais tarde na semana: não pode roubar o pico.
        ...thread(
          "c2",
          ["outbound", "2026-08-19T09:00:00Z"],
          ["inbound", "2026-08-19T15:00:00Z"],
          ["outbound", "2026-08-26T09:00:00Z"],
          ["inbound", "2026-08-26T15:00:00Z"],
        ),
      ],
      "UTC",
    );
    expect(r.total).toBe(4);
    expect(r.peak).toEqual({ weekday: 2, hour: 10, count: 2 });
  });

  it("data inválida é ignorada em vez de virar célula NaN", () => {
    const r = computeContactMap(
      thread("c1", ["outbound", "2026-08-17T09:00:00Z"], ["inbound", "não é data"]),
      "UTC",
    );
    expect(r.total).toBe(0);
    expect(r.cells).toEqual([]);
  });
});
