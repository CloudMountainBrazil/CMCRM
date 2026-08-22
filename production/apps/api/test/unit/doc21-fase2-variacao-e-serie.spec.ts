import { describe, expect, it } from "vitest";
import type { PipelineHealthMetrics } from "db";
import {
  apuratedSparkline,
  buildTrendWindow,
  pointsDelta,
  relativeDeltaPct,
  trendOf,
  TREND_WINDOW_DAYS,
} from "../../src/common/trend-window.js";
import {
  completenessTrend,
  countTrend,
  notaDaSerie,
  serieContinua,
  type HealthSeriesPoint,
} from "../../src/modules/analytics/registry-summary.js";

/**
 * doc 21 Fase 2 — as regras que decidem **se** há variação, **em que unidade** ela é dita e
 * **quando** existe série. São as três coisas que, erradas, produzem um cartão que parece certo:
 * um verde não apurado, um "+25%" onde cabiam "10 pts", e uma reta desenhada a partir de uma
 * única medição do presente.
 */

const M = (parcial: Partial<PipelineHealthMetrics>): PipelineHealthMetrics =>
  ({
    opportunitiesOpen: 0,
    opportunitiesOpenValue: 0,
    opportunitiesWithoutNextAction: 0,
    opportunitiesWithoutNextActionValue: 0,
    opportunitiesWithRisks1: 0,
    opportunitiesWithRisks2Plus: 0,
    opportunitiesWithoutCloseDate: 0,
    opportunitiesStale14d: 0,
    peopleTotal: 0,
    peopleWithoutPhone: 0,
    leadsAmbiguous: 0,
    companiesTotal: 0,
    companiesWithoutGroup: 0,
    companiesIrregular: 0,
    ...parcial,
  }) as PipelineHealthMetrics;

const ponto = (capturedOn: string, parcial: Partial<PipelineHealthMetrics>): HealthSeriesPoint => ({
  capturedOn,
  metrics: M(parcial),
});

describe("direção da variação (trendOf)", () => {
  /**
   * O achado que originou a função. O código anterior fazia `(delta ?? 0) >= 0 ? "positivo" :
   * "negativo"`: sem base de comparação nenhuma, o cartão saía VERDE, afirmando uma melhora que
   * ninguém mediu — e contradizendo o próprio tipo, que já declarava `neutro` como "o estado de
   * sem base de comparação".
   */
  it("sem variação apurada é neutro, nunca positivo", () => {
    expect(trendOf(undefined, "maior-e-melhor")).toBe("neutro");
    expect(trendOf(null, "maior-e-melhor")).toBe("neutro");
    expect(trendOf(Number.NaN, "menor-e-melhor")).toBe("neutro");
  });

  it("variação exatamente zero é neutro — 'não mudou' não é uma direção", () => {
    expect(trendOf(0, "maior-e-melhor")).toBe("neutro");
    expect(trendOf(0, "menor-e-melhor")).toBe("neutro");
  });

  /** A regra que o cabeçalho do `KpiCard` fixa: `trend` é leitura de negócio, não sinal. */
  it("num indicador em que MENOR é melhor, a queda sai positiva", () => {
    expect(trendOf(-12, "menor-e-melhor")).toBe("positivo");
    expect(trendOf(12, "menor-e-melhor")).toBe("negativo");
    expect(trendOf(-12, "maior-e-melhor")).toBe("negativo");
    expect(trendOf(12, "maior-e-melhor")).toBe("positivo");
  });
});

describe("as duas unidades de variação", () => {
  it("relativeDeltaPct mede em relação a si mesmo", () => {
    expect(relativeDeltaPct(150, 100)).toBe(50);
    expect(relativeDeltaPct(80, 100)).toBe(-20);
  });

  /** Sair de zero não tem variação percentual definida — inventar "+100%" seria afirmar uma proporção inexistente. */
  it("relativeDeltaPct devolve indefinido quando a base é zero ou ausente", () => {
    expect(relativeDeltaPct(10, 0)).toBeUndefined();
    expect(relativeDeltaPct(10, undefined)).toBeUndefined();
    expect(relativeDeltaPct(10, null)).toBeUndefined();
  });

  /** Onde o indicador JÁ é percentual: 40% → 50% são 10 pontos, e não "+25%". */
  it("pointsDelta mede em pontos percentuais, e aceita base zero", () => {
    expect(pointsDelta(50, 40)).toBe(10);
    expect(pointsDelta(12, 0)).toBe(12);
    expect(pointsDelta(12, undefined)).toBeUndefined();
  });
});

describe("quando existe série", () => {
  it("um ponto só não vira série — seria uma reta afirmando estabilidade", () => {
    expect(apuratedSparkline([42])).toEqual([]);
    expect(apuratedSparkline([])).toEqual([]);
    expect(apuratedSparkline([41, 42])).toEqual([41, 42]);
  });

  /** Campo novo de métrica só existe a partir do dia em que passou a ser medido. */
  it("serieContinua pega só o sufixo em que o campo existe", () => {
    const pontos = [
      ponto("2026-08-16", {}),
      ponto("2026-08-17", {}),
      ponto("2026-08-18", { companiesWithCnpj: 10 }),
      ponto("2026-08-19", { companiesWithCnpj: 12 }),
    ];
    expect(serieContinua(pontos, (m) => m.companiesWithCnpj)).toEqual({
      valores: [10, 12],
      desde: "2026-08-18",
    });
  });

  /**
   * Um buraco no meio corta a série ali. Filtrar os ausentes costuraria dois trechos NÃO
   * adjacentes e os desenharia como uma linha contínua — que é inventar a tendência do intervalo.
   */
  it("um dia sem o campo no meio corta a série, não é costurado", () => {
    const pontos = [
      ponto("2026-08-16", { companiesWithCnpj: 4 }),
      ponto("2026-08-17", {}),
      ponto("2026-08-18", { companiesWithCnpj: 10 }),
      ponto("2026-08-19", { companiesWithCnpj: 12 }),
    ];
    expect(serieContinua(pontos, (m) => m.companiesWithCnpj).valores).toEqual([10, 12]);
  });

  it("sem nenhum snapshot não há série nem variação, e a nota diz isso", () => {
    const t = countTrend(30, [], (m) => m.companiesTotal, "maior-e-melhor");
    expect(t.sparkline).toEqual([]);
    expect(t.previous).toBeNull();
    expect(t.deltaPct).toBeUndefined();
    expect(t.trend).toBe("neutro");
    expect(notaDaSerie(0, TREND_WINDOW_DAYS, false)).toMatch(/ainda não há histórico/);
  });

  it("quem tem recorte de perfil recebe a nota de perfil, não a de série vazia", () => {
    expect(notaDaSerie(0, TREND_WINDOW_DAYS, true)).toMatch(/perfil de acesso/);
  });
});

describe("indicador de contagem", () => {
  it("compara com o começo da janela e devolve variação relativa", () => {
    const pontos = [
      ponto("2026-08-18", { companiesTotal: 100 }),
      ponto("2026-08-19", { companiesTotal: 110 }),
    ];
    const t = countTrend(120, pontos, (m) => m.companiesTotal, "maior-e-melhor");
    expect(t.previous).toBe(100);
    expect(t.deltaPct).toBe(20);
    expect(t.trend).toBe("positivo");
    expect(t.sparkline).toEqual([100, 110, 120]);
  });

  /** "Sem probabilidade" é o caso real de menor-é-melhor na faixa de Pipeline. */
  it("num indicador de menor-é-melhor, a queda sai verde", () => {
    const pontos = [
      ponto("2026-08-18", { opportunitiesWithoutProbability: 20 }),
      ponto("2026-08-19", { opportunitiesWithoutProbability: 16 }),
    ];
    const t = countTrend(12, pontos, (m) => m.opportunitiesWithoutProbability, "menor-e-melhor");
    expect(t.deltaPct).toBe(-40);
    expect(t.trend).toBe("positivo");
  });
});

describe("indicador de completude", () => {
  /**
   * A tela mostra "50%". A variação tem que ser em PONTOS: de 40% para 50% são 10 pontos.
   * Medida como variação relativa daria "+25%", que é a resposta de outra pergunta.
   */
  it("varia em pontos percentuais, não em percentual do percentual", () => {
    const pontos = [
      ponto("2026-08-18", { companiesTotal: 100, companiesWithCnpj: 40 }),
      ponto("2026-08-19", { companiesTotal: 100, companiesWithCnpj: 45 }),
    ];
    const t = completenessTrend(
      50,
      100,
      pontos,
      (m) => m.companiesWithCnpj,
      (m) => m.companiesTotal,
    );
    expect(t.percent).toBe(50);
    expect(t.previousPercent).toBe(40);
    expect(t.deltaPts).toBe(10);
    expect(t.trend).toBe("positivo");
    expect(t.value).toBe(50);
    expect(t.total).toBe(100);
    expect(t.sparkline).toEqual([40, 45, 50]);
  });

  /**
   * A proporção é o que muda, não o absoluto: uma carteira que dobrou de tamanho mantendo a
   * mesma cobertura não melhorou nem piorou, e o cartão precisa dizer isso.
   */
  it("o denominador entra na conta — mesmo absoluto com base maior é queda", () => {
    const pontos = [ponto("2026-08-19", { companiesTotal: 100, companiesWithCnpj: 50 })];
    const t = completenessTrend(
      50,
      200,
      pontos,
      (m) => m.companiesWithCnpj,
      (m) => m.companiesTotal,
    );
    expect(t.previousPercent).toBe(50);
    expect(t.percent).toBe(25);
    expect(t.deltaPts).toBe(-25);
    expect(t.trend).toBe("negativo");
  });

  it("total zero não vira divisão por zero nem NaN na tela", () => {
    const t = completenessTrend(
      0,
      0,
      [],
      (m) => m.companiesWithCnpj,
      (m) => m.companiesTotal,
    );
    expect(t.percent).toBe(0);
    expect(t.trend).toBe("neutro");
    expect(t.sparkline).toEqual([]);
  });
});

describe("janela de comparação", () => {
  it("a janela anterior tem a mesma largura e termina onde a atual começa", () => {
    const agora = new Date("2026-08-22T15:00:00.000Z");
    const w = buildTrendWindow(TREND_WINDOW_DAYS, agora);
    expect(w.dayKeys).toHaveLength(7);
    expect(w.dayKeys[0]).toBe("2026-08-16");
    expect(w.dayKeys[6]).toBe("2026-08-22");
    expect(w.cutoffStart.toISOString()).toBe("2026-08-16T00:00:00.000Z");
    expect(w.previousWindowStart.toISOString()).toBe("2026-08-09T00:00:00.000Z");
  });
});
