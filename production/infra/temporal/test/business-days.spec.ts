import { describe, expect, it } from "vitest";
import {
  elapsedDays,
  isBusinessDay,
  type BusinessCalendar,
} from "../src/sla/business-days.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A4) — contagem de SLA em dias
 * úteis com horário comercial e feriados por organização.
 *
 * Testa lógica de data pura, que é onde erro passa despercebido: fim de semana, feriado fixo vs.
 * móvel, fuso da organização (não do processo) e — o mais importante — que **desligado o
 * comportamento é idêntico ao de antes desta fase**, porque `business_days_only` nasce `false` e
 * nenhuma organização existente pode mudar de comportamento em silêncio.
 */

const SEG_A_SEX = {
  "1": { start: "09:00", end: "18:00" },
  "2": { start: "09:00", end: "18:00" },
  "3": { start: "09:00", end: "18:00" },
  "4": { start: "09:00", end: "18:00" },
  "5": { start: "09:00", end: "18:00" },
};

function calendar(overrides: Partial<BusinessCalendar> = {}): BusinessCalendar {
  return {
    businessDaysOnly: true,
    businessHours: SEG_A_SEX,
    holidays: [],
    timezone: "America/Sao_Paulo",
    ...overrides,
  };
}

describe("SLA em dias úteis (Fase 3, A4)", () => {
  it("desligado: conta dias corridos, exatamente como antes desta fase", () => {
    const cal = calendar({ businessDaysOnly: false });
    // Sexta 2026-08-07 → quarta 2026-08-12 são 5 dias corridos, 3 deles úteis.
    // Com a contagem desligada tem de devolver 5 — o comportamento herdado.
    const from = new Date("2026-08-07T12:00:00-03:00");
    const to = new Date("2026-08-12T12:00:00-03:00");
    expect(elapsedDays(from, to, cal)).toBe(5);
  });

  it("ligado: pula sábado e domingo", () => {
    const cal = calendar();
    // Sexta → quarta: sábado e domingo não contam, sobram seg/ter/qua = 3.
    const from = new Date("2026-08-07T12:00:00-03:00");
    const to = new Date("2026-08-12T12:00:00-03:00");
    expect(elapsedDays(from, to, cal)).toBe(3);
  });

  it("ligado: pula feriado fixo em qualquer ano (recurring_yearly)", () => {
    // 2026-09-07 é uma segunda-feira (Independência). Com o feriado marcado como recorrente,
    // o ANO gravado é irrelevante — o casamento é por dia/mês.
    const cal = calendar({
      holidays: [{ holidayDate: "2020-09-07", recurringYearly: true }],
    });
    // Sexta 04/09 → terça 08/09: sáb, dom e a segunda feriada saem; sobra só a terça.
    const from = new Date("2026-09-04T12:00:00-03:00");
    const to = new Date("2026-09-08T12:00:00-03:00");
    expect(elapsedDays(from, to, cal)).toBe(1);
  });

  it("feriado NÃO recorrente só vale no ano exato (caso do Carnaval, que muda de data)", () => {
    const cal = calendar({
      holidays: [{ holidayDate: "2027-09-07", recurringYearly: false }],
    });
    // Mesmo intervalo do teste anterior, mas o feriado está cadastrado para 2027 — em 2026 a
    // segunda 07/09 conta como dia útil.
    const from = new Date("2026-09-04T12:00:00-03:00");
    const to = new Date("2026-09-08T12:00:00-03:00");
    expect(elapsedDays(from, to, cal)).toBe(2);
  });

  it("dia sem faixa de horário comercial não é dia útil (semana de 4 dias)", () => {
    // Organização que não trabalha na sexta: remove o "5".
    const semSexta = { ...SEG_A_SEX };
    delete (semSexta as Record<string, unknown>)["5"];
    const cal = calendar({ businessHours: semSexta });

    // Quinta 2026-08-06 → segunda 2026-08-10: sexta (não trabalha), sáb, dom saem; sobra a segunda.
    const from = new Date("2026-08-06T12:00:00-03:00");
    const to = new Date("2026-08-10T12:00:00-03:00");
    expect(elapsedDays(from, to, cal)).toBe(1);
  });

  it("recorta o dia no fuso da ORGANIZAÇÃO, não do processo", () => {
    // 2026-08-08T02:00Z é sexta 23h em São Paulo e já sábado em UTC. Um sábado em São Paulo só
    // começa 3h depois — se a implementação usasse UTC, este dia seria descartado por engano.
    const spCal = calendar({ timezone: "America/Sao_Paulo" });
    const utcCal = calendar({ timezone: "UTC" });
    const instant = new Date("2026-08-08T02:00:00Z");
    expect(isBusinessDay(instant, spCal)).toBe(true);
    expect(isBusinessDay(instant, utcCal)).toBe(false);
  });

  it("nenhum dia útil configurado cai para dias corridos em vez de travar em zero", () => {
    // Armadilha real: uma organização que apagou todas as faixas de horário comercial teria
    // contagem 0 para sempre e o SLA NUNCA dispararia — falha silenciosa. Cai para dias corridos.
    const cal = calendar({ businessHours: {} });
    const from = new Date("2026-08-07T12:00:00-03:00");
    const to = new Date("2026-08-12T12:00:00-03:00");
    expect(elapsedDays(from, to, cal)).toBe(5);
  });

  it("intervalo menor que um dia é zero, não negativo", () => {
    const cal = calendar();
    const from = new Date("2026-08-10T14:00:00-03:00");
    const to = new Date("2026-08-10T18:00:00-03:00");
    expect(elapsedDays(from, to, cal)).toBe(0);
    // E um `to` anterior ao `from` (relógio ajustado para trás) também não vira negativo.
    expect(elapsedDays(to, from, cal)).toBe(0);
  });
});
