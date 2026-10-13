import { describe, expect, it } from "vitest";
import { compararPorDiaInteiroPrimeiro, type CalendarEvent } from "./EventManager.js";

/**
 * Feedbacks do dono (13/10/2026): "Dia inteiro" no Calendário — dia inteiro (`allDay: true`)
 * sempre antes dos eventos com hora, usado pelo `.sort()` de Mês e Lista. Dentro do mesmo
 * grupo (dois all_day, ou dois com hora), ordena por horário de início.
 */
function evento(partial: Partial<CalendarEvent> & { id: string }): CalendarEvent {
  return {
    title: partial.title ?? partial.id,
    startTime: partial.startTime ?? new Date("2026-10-13T00:00:00-03:00"),
    endTime: partial.endTime ?? new Date("2026-10-13T01:00:00-03:00"),
    color: "ciano",
    ...partial,
  };
}

describe("compararPorDiaInteiroPrimeiro", () => {
  it("coloca o evento de dia inteiro antes do evento com hora, mesmo chegando depois no array", () => {
    const comHora = evento({ id: "com-hora", startTime: new Date("2026-10-13T08:00:00-03:00") });
    const diaInteiro = evento({ id: "dia-inteiro", allDay: true });
    const ordenado = [comHora, diaInteiro].sort(compararPorDiaInteiroPrimeiro);
    expect(ordenado.map((e) => e.id)).toEqual(["dia-inteiro", "com-hora"]);
  });

  it("ordena dois eventos de dia inteiro entre si pelo horário de início", () => {
    const tarde = evento({
      id: "tarde",
      allDay: true,
      startTime: new Date("2026-10-13T12:00:00-03:00"),
    });
    const manha = evento({
      id: "manha",
      allDay: true,
      startTime: new Date("2026-10-13T00:00:00-03:00"),
    });
    const ordenado = [tarde, manha].sort(compararPorDiaInteiroPrimeiro);
    expect(ordenado.map((e) => e.id)).toEqual(["manha", "tarde"]);
  });

  it("ordena dois eventos com hora entre si pelo horário de início (comportamento preexistente)", () => {
    const tarde = evento({ id: "tarde", startTime: new Date("2026-10-13T14:00:00-03:00") });
    const manha = evento({ id: "manha", startTime: new Date("2026-10-13T09:00:00-03:00") });
    const ordenado = [tarde, manha].sort(compararPorDiaInteiroPrimeiro);
    expect(ordenado.map((e) => e.id)).toEqual(["manha", "tarde"]);
  });

  it("trata allDay ausente (undefined) como false, sem quebrar a ordenação", () => {
    const diaInteiro = evento({ id: "dia-inteiro", allDay: true });
    const semCampo = evento({ id: "sem-campo", startTime: new Date("2026-10-13T06:00:00-03:00") });
    const ordenado = [semCampo, diaInteiro].sort(compararPorDiaInteiroPrimeiro);
    expect(ordenado.map((e) => e.id)).toEqual(["dia-inteiro", "sem-campo"]);
  });
});
