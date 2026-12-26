import { describe, expect, it } from "vitest";
import {
  pickCurrentOrgTarget,
  sortCalendarEventsForAgenda,
  sortPersonalTargets,
  type ForecastTargetLike,
} from "../../src/modules/today/today-overview-targets.js";

/**
 * **Fase de correção CMCRM, "Meu Dia" (13/10/2026) — meta de organização VIGENTE, não a
 * primeira do array.** Funções puras, sem banco: o achado era que `forecast.find(...)` pegava
 * qualquer meta de organização, inclusive uma futura, e a tela mostrava 0% de um alvo que
 * ainda nem começou.
 */

const SP = "America/Sao_Paulo";

function orgTarget(
  overrides: Partial<ForecastTargetLike> & { id: string },
): ForecastTargetLike & { id: string } {
  return {
    source: "oficial",
    targetType: "organizacao",
    periodStart: "2026-01-01",
    periodEnd: "2026-12-31",
    ...overrides,
  };
}

describe("pickCurrentOrgTarget", () => {
  it("com metas de out/2026, out–dez/2026, 2026 e jan–mar/2027, a escolhida em 13/10/2026 é a de out/2026", () => {
    const forecast = [
      orgTarget({ id: "ano-2026", periodStart: "2026-01-01", periodEnd: "2026-12-31" }),
      orgTarget({ id: "trimestre-out-dez", periodStart: "2026-10-01", periodEnd: "2026-12-31" }),
      orgTarget({ id: "mes-out", periodStart: "2026-10-01", periodEnd: "2026-10-31" }),
      orgTarget({
        id: "trimestre-jan-mar-2027",
        periodStart: "2027-01-01",
        periodEnd: "2027-03-31",
      }),
    ];

    const escolhida = pickCurrentOrgTarget(forecast, new Date("2026-10-13T15:00:00.000Z"), SP);

    expect(escolhida?.id).toBe("mes-out");
  });

  it("só meta futura: null", () => {
    const forecast = [
      orgTarget({ id: "futura", periodStart: "2027-01-01", periodEnd: "2027-03-31" }),
    ];

    expect(pickCurrentOrgTarget(forecast, new Date("2026-10-13T15:00:00.000Z"), SP)).toBeNull();
  });

  it("só meta passada: null", () => {
    const forecast = [
      orgTarget({ id: "passada", periodStart: "2026-01-01", periodEnd: "2026-03-31" }),
    ];

    expect(pickCurrentOrgTarget(forecast, new Date("2026-10-13T15:00:00.000Z"), SP)).toBeNull();
  });

  it("limite inicial do período (00:00 em São Paulo) conta como vigente", () => {
    const forecast = [
      orgTarget({ id: "mes-out", periodStart: "2026-10-01", periodEnd: "2026-10-31" }),
    ];
    // 2026-10-01T00:00:00 em América/São Paulo (UTC-3) = 2026-10-01T03:00:00Z.
    const escolhida = pickCurrentOrgTarget(forecast, new Date("2026-10-01T03:00:00.000Z"), SP);
    expect(escolhida?.id).toBe("mes-out");
  });

  it("limite final do período (23:59 em São Paulo) conta como vigente", () => {
    const forecast = [
      orgTarget({ id: "mes-out", periodStart: "2026-10-01", periodEnd: "2026-10-31" }),
    ];
    // 2026-10-31T23:59:00 em América/São Paulo (UTC-3) = 2026-11-01T02:59:00Z.
    const escolhida = pickCurrentOrgTarget(forecast, new Date("2026-11-01T02:59:00.000Z"), SP);
    expect(escolhida?.id).toBe("mes-out");
  });

  it("sem meta de organização nenhuma: null", () => {
    expect(pickCurrentOrgTarget([], new Date("2026-10-13T15:00:00.000Z"), SP)).toBeNull();
  });

  it("ignora meta pessoal mesmo com targetType organizacao e período vigente", () => {
    const forecast = [orgTarget({ id: "pessoal-vigente", source: "pessoal" })];
    expect(pickCurrentOrgTarget(forecast, new Date("2026-10-13T15:00:00.000Z"), SP)).toBeNull();
  });
});

describe("sortPersonalTargets", () => {
  it("vigentes primeiro (menor período primeiro), depois futuras (mais próxima primeiro), depois passadas (mais recente primeiro)", () => {
    const now = new Date("2026-10-13T15:00:00.000Z");
    const targets = [
      orgTarget({ id: "passada-antiga", periodStart: "2026-01-01", periodEnd: "2026-01-31" }),
      orgTarget({ id: "futura-distante", periodStart: "2027-04-01", periodEnd: "2027-06-30" }),
      orgTarget({ id: "vigente-mes", periodStart: "2026-10-01", periodEnd: "2026-10-31" }),
      orgTarget({
        id: "vigente-trimestre",
        periodStart: "2026-10-01",
        periodEnd: "2026-12-31",
      }),
      orgTarget({ id: "passada-recente", periodStart: "2026-09-01", periodEnd: "2026-09-30" }),
      orgTarget({ id: "futura-proxima", periodStart: "2026-11-01", periodEnd: "2026-11-30" }),
    ];

    const ordenada = sortPersonalTargets(targets, now, SP).map((t) => t.id);

    expect(ordenada).toEqual([
      "vigente-mes",
      "vigente-trimestre",
      "futura-proxima",
      "futura-distante",
      "passada-recente",
      "passada-antiga",
    ]);
  });
});

describe("sortCalendarEventsForAgenda", () => {
  it("evento de dia inteiro vem antes dos com hora, independentemente da ordem de chegada", () => {
    const events = [
      { id: "com-hora-1", allDay: false, startsAt: "2026-10-13T10:00:00.000Z" },
      { id: "dia-inteiro", allDay: true, startsAt: "2026-10-13T00:00:00.000Z" },
      { id: "com-hora-2", allDay: false, startsAt: "2026-10-13T09:00:00.000Z" },
    ];

    const ordenados = sortCalendarEventsForAgenda(events).map((e) => e.id);

    expect(ordenados).toEqual(["dia-inteiro", "com-hora-2", "com-hora-1"]);
  });
});

describe("meta vigente no fuso da organização", () => {
  // 31/12 às 23h30 em Manaus já é 00h30 de 01/01 em São Paulo.
  const agora = new Date("2027-01-01T03:30:00.000Z");
  const metas = [
    orgTarget({ id: "janeiro", periodStart: "2027-01-01", periodEnd: "2027-01-31" }),
    orgTarget({ id: "dezembro", periodStart: "2026-12-01", periodEnd: "2026-12-31" }),
  ];

  it("Meta vigente segue em dezembro em Manaus", () => {
    expect(pickCurrentOrgTarget(metas, agora, "America/Manaus")?.id).toBe("dezembro");
  });

  it("Minhas metas põe a de dezembro primeiro em Manaus", () => {
    expect(sortPersonalTargets(metas, agora, "America/Manaus")[0]?.id).toBe("dezembro");
  });
});
