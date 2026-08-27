import { describe, expect, it } from "vitest";
import {
  calcularMediaDaEquipe,
  type EventoParaMedia,
} from "../../src/modules/presales/presales-response-times.js";

/**
 * F5 do doc 16 (D20) — a média que o vendedor lê ao lado do tempo da demanda dele.
 *
 * Pura, e provada sem banco pelo mesmo motivo do emparelhamento do KPI da F4: é a REGRA de um
 * número que vai aparecer na tela e ser usado para prometer prazo a cliente.
 */

function ev(over: Partial<EventoParaMedia> & { demandId: string; event: string }): EventoParaMedia {
  return {
    occurredAt: "2026-08-27T12:00:00.000Z",
    elapsedSinceSentSeconds: null,
    elapsedSinceAssignedSeconds: null,
    ...over,
  };
}

describe("cdc16 F5 — a média da equipe", () => {
  it("sem evento nenhum, tudo é nulo e a amostra é zero — e não zero segundos", () => {
    // "0 min" leria como "a equipe assume instantaneamente", que é o contrário
    // do que a ausência de dado quer dizer.
    const m = calcularMediaDaEquipe([]);
    expect(m.ateAssumirSegundos).toBeNull();
    expect(m.amostraAteAssumir).toBe(0);
    expect(m.demandas).toBe(0);
  });

  it("média por etapa, com o denominador ao lado", () => {
    const m = calcularMediaDaEquipe([
      ev({ demandId: "d1", event: "assigned", elapsedSinceSentSeconds: 3600 }),
      ev({ demandId: "d2", event: "assigned", elapsedSinceSentSeconds: 10800 }),
      ev({ demandId: "d1", event: "in_analysis", elapsedSinceAssignedSeconds: 1800 }),
      ev({ demandId: "d1", event: "completed", elapsedSinceSentSeconds: 86400 }),
    ]);
    expect(m.ateAssumirSegundos).toBe(7200);
    expect(m.amostraAteAssumir).toBe(2);
    expect(m.ateAnaliseSegundos).toBe(1800);
    expect(m.amostraAteAnalise).toBe(1);
    expect(m.ateConcluirSegundos).toBe(86400);
    expect(m.demandas).toBe(2);
  });

  it("`reassigned` NÃO conta como atribuição: mediria a troca de pessoa, não o pegar o trabalho", () => {
    const m = calcularMediaDaEquipe([
      ev({ demandId: "d1", event: "assigned", elapsedSinceSentSeconds: 3600 }),
      ev({
        demandId: "d1",
        event: "reassigned",
        elapsedSinceSentSeconds: 999999,
        occurredAt: "2026-08-28T12:00:00.000Z",
      }),
    ]);
    expect(m.ateAssumirSegundos).toBe(3600);
    expect(m.amostraAteAssumir).toBe(1);
  });

  it("uma demanda contribui UMA vez por etapa, e vence o evento mais antigo", () => {
    // Uma reentrega da mesma transição com outra chave produz duas linhas na
    // timeline (a F3 decidiu que repetir não é erro). Contar as duas dobraria o
    // peso daquela demanda na média.
    const m = calcularMediaDaEquipe([
      ev({
        demandId: "d1",
        event: "assigned",
        elapsedSinceSentSeconds: 7200,
        occurredAt: "2026-08-27T14:00:00.000Z",
      }),
      ev({
        demandId: "d1",
        event: "assigned",
        elapsedSinceSentSeconds: 3600,
        occurredAt: "2026-08-27T12:00:00.000Z",
      }),
    ]);
    expect(m.amostraAteAssumir).toBe(1);
    expect(m.ateAssumirSegundos).toBe(3600);
  });

  it("medição negativa é descartada: relógio fora de sincronia não é trabalho instantâneo", () => {
    const m = calcularMediaDaEquipe([
      ev({ demandId: "d1", event: "assigned", elapsedSinceSentSeconds: -30 }),
      ev({ demandId: "d2", event: "assigned", elapsedSinceSentSeconds: 3600 }),
    ]);
    expect(m.amostraAteAssumir).toBe(1);
    expect(m.ateAssumirSegundos).toBe(3600);
  });

  it("evento sem medição entra na contagem de demandas e não na média", () => {
    const m = calcularMediaDaEquipe([ev({ demandId: "d1", event: "assigned" })]);
    expect(m.demandas).toBe(1);
    expect(m.amostraAteAssumir).toBe(0);
    expect(m.ateAssumirSegundos).toBeNull();
  });
});
