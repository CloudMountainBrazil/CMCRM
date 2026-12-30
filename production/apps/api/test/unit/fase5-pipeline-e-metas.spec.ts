import { describe, expect, it } from "vitest";
import { attainmentRatio, findMetric } from "../../src/modules/sales-targets/metric-catalog.js";
import {
  evaluateTarget,
  measureMetric,
  summarizeCascade,
  type MeasurementData,
} from "../../src/modules/analytics/target-measurement.js";
import {
  computeStageAnalytics,
  type StageTransitionLike,
} from "../../src/modules/analytics/stage-analytics.js";
import { assessOpportunityRisk } from "../../src/modules/analytics/risk-assessment.js";

/**
 * Fase 5 do doc 14. Os três motores desta fase são funções puras de propósito: é aqui que
 * mora o erro que nenhuma tela denuncia — uma meta "menor é melhor" apurada ao contrário
 * mostra 150% e parece ótima, um gargalo afirmado com 2 amostras parece um fato, e uma
 * cascata que soma taxa de vitória parece uma conta.
 */

const NOW = new Date("2026-08-13T12:00:00Z");

function emptyData(): MeasurementData {
  return {
    closed: [],
    open: [],
    meetings: [],
    tasksCompleted: [],
    communications: [],
    responseHours: [],
  };
}

describe("direção da métrica (o erro que o §2 da Fase 5 aponta pelo nome)", () => {
  it("em 'menor é melhor', ficar ABAIXO da meta é atingir mais que 100%", () => {
    // Meta: fechar em 30 dias. Real: 20 dias. Isso é bater a meta com folga.
    expect(attainmentRatio("menor_melhor", 30, 20)).toBeCloseTo(1.5, 5);
    // Real 60 dias contra meta de 30 = metade do desempenho, não o dobro.
    expect(attainmentRatio("menor_melhor", 30, 60)).toBeCloseTo(0.5, 5);
  });

  it("em 'maior é melhor', a razão é a direta", () => {
    expect(attainmentRatio("maior_melhor", 100_000, 150_000)).toBeCloseTo(1.5, 5);
  });

  it("as duas métricas que o §2 cita são 'menor é melhor' no catálogo", () => {
    expect(findMetric("ciclo_venda_dias")?.direction).toBe("menor_melhor");
    expect(findMetric("tempo_resposta_horas")?.direction).toBe("menor_melhor");
  });

  it("um ciclo de venda que DOBROU não é classificado como atingido", () => {
    const progress = evaluateTarget(
      "ciclo_venda_dias",
      30,
      60,
      new Date("2026-08-01T00:00:00Z"),
      new Date("2026-08-31T23:59:59Z"),
      NOW,
    );
    expect(progress.attainment).toBeCloseTo(0.5, 5);
    expect(progress.status).toBe("em_risco");
  });
});

describe("apuração das métricas", () => {
  const data: MeasurementData = {
    closed: [
      {
        ownerUserId: "u1",
        stageType: "ganha",
        value: 100_000,
        closedAt: "2026-08-05T00:00:00Z",
        createdAt: "2026-07-06T00:00:00Z",
      },
      {
        ownerUserId: "u1",
        stageType: "perdida",
        value: 50_000,
        closedAt: "2026-08-06T00:00:00Z",
        createdAt: "2026-08-01T00:00:00Z",
      },
      {
        ownerUserId: "u2",
        stageType: "ganha",
        value: 200_000,
        closedAt: "2026-08-07T00:00:00Z",
        createdAt: "2026-07-08T00:00:00Z",
      },
      // Fora do período — não pode entrar em nenhuma conta do mês.
      {
        ownerUserId: "u1",
        stageType: "ganha",
        value: 999_999,
        closedAt: "2026-06-10T00:00:00Z",
        createdAt: "2026-05-01T00:00:00Z",
      },
    ],
    open: [
      {
        ownerUserId: "u1",
        value: 80_000,
        probability: 50,
        nextAction: null,
        createdAt: "2026-08-02T00:00:00Z",
        status: "aberta",
      },
      {
        ownerUserId: "u2",
        value: 40_000,
        probability: 25,
        nextAction: "Ligar",
        createdAt: "2026-08-03T00:00:00Z",
        status: "aberta",
      },
    ],
    meetings: [
      { userId: "u1", at: "2026-08-04T00:00:00Z" },
      { userId: "u1", at: "2026-07-04T00:00:00Z" },
    ],
    tasksCompleted: [{ userId: "u1", at: "2026-08-05T00:00:00Z" }],
    communications: [{ userId: "u2", at: "2026-08-05T00:00:00Z" }],
    responseHours: [
      { assigneeUserId: "u1", hours: 2 },
      { assigneeUserId: "u2", hours: 6 },
    ],
  };
  const period = {
    periodStart: new Date("2026-08-01T00:00:00Z"),
    periodEnd: new Date("2026-08-31T23:59:59Z"),
  };

  it("receita ganha soma só o que fechou DENTRO do período e do escopo", () => {
    expect(measureMetric("receita_ganha", { ownerIds: ["u1"], ...period }, data)).toBe(100_000);
    // `ownerIds: null` = organização inteira, o topo da cascata.
    expect(measureMetric("receita_ganha", { ownerIds: null, ...period }, data)).toBe(300_000);
  });

  it("taxa de vitória usa ganhas ÷ (ganhas + perdidas) do período", () => {
    expect(measureMetric("taxa_vitoria", { ownerIds: ["u1"], ...period }, data)).toBeCloseTo(50, 5);
  });

  it("métrica sem amostra devolve null (sem dado), nunca 0", () => {
    // Zero venda fechada e ciclo de venda zero são coisas diferentes.
    expect(measureMetric("ciclo_venda_dias", { ownerIds: ["u9"], ...period }, data)).toBeNull();
    expect(measureMetric("ticket_medio", { ownerIds: ["u9"], ...period }, data)).toBeNull();
    expect(measureMetric("receita_ganha", { ownerIds: ["u9"], ...period }, emptyData())).toBe(0);
  });

  it("atividade conta só o que caiu no período", () => {
    expect(measureMetric("reunioes_realizadas", { ownerIds: ["u1"], ...period }, data)).toBe(1);
  });

  it("forecast ponderado usa a probabilidade real de cada oportunidade", () => {
    expect(measureMetric("forecast_ponderado", { ownerIds: null, ...period }, data)).toBe(50_000);
  });

  it("tempo de resposta é média das primeiras respostas do escopo", () => {
    expect(measureMetric("tempo_resposta_horas", { ownerIds: ["u1"], ...period }, data)).toBe(2);
    expect(measureMetric("tempo_resposta_horas", { ownerIds: null, ...period }, data)).toBe(4);
  });
});

describe("cascata", () => {
  it("soma as filhas e diz quanto falta alocar numa métrica somável", () => {
    const cascade = summarizeCascade(true, 1_000_000, [400_000, 350_000]);
    expect(cascade).toEqual({ allocated: 750_000, unallocated: 250_000, overAllocated: false });
  });

  it("sinaliza distribuição acima da meta do pai", () => {
    expect(summarizeCascade(true, 100, [70, 50])?.overAllocated).toBe(true);
  });

  it("recusa somar métrica NÃO somável — média de taxas não é a taxa do time", () => {
    expect(summarizeCascade(false, 60, [50, 70])).toBeNull();
  });
});

describe("tempo por etapa e gargalo (histórico real de transições)", () => {
  function transition(
    partial: Partial<StageTransitionLike> & {
      opportunityId: string;
      toStageId: string;
      changedAt: string;
    },
  ): StageTransitionLike {
    return {
      fromStageId: null,
      toStageName: partial.toStageId,
      toStageType: "aberta",
      toStageOrder: 1,
      pipelineId: "p1",
      status: "aberta",
      value: 1000,
      ownerUserId: "u1",
      dealType: "nova_venda",
      ...partial,
    };
  }

  it("mede permanência só de quem SAIU, e espera de quem está parado", () => {
    const result = computeStageAnalytics(
      [
        transition({
          opportunityId: "o1",
          toStageId: "s1",
          toStageOrder: 1,
          changedAt: "2026-08-01T00:00:00Z",
        }),
        transition({
          opportunityId: "o1",
          toStageId: "s2",
          toStageOrder: 2,
          changedAt: "2026-08-05T00:00:00Z",
        }),
        transition({
          opportunityId: "o2",
          toStageId: "s1",
          toStageOrder: 1,
          changedAt: "2026-08-03T00:00:00Z",
        }),
      ],
      new Date("2026-08-13T00:00:00Z"),
    );
    const s1 = result.stages.find((stage) => stage.stageId === "s1")!;
    expect(s1.entries).toBe(2);
    expect(s1.sampleSize).toBe(1);
    expect(s1.avgDaysCompleted).toBeCloseTo(4, 5);
    expect(s1.currentCount).toBe(1);
    expect(s1.avgDaysCurrent).toBeCloseTo(10, 5);
    expect(s1.conversionRate).toBeCloseTo(0.5, 5);
  });

  it("voltar de etapa não conta como avanço", () => {
    const result = computeStageAnalytics(
      [
        transition({
          opportunityId: "o1",
          toStageId: "s2",
          toStageOrder: 2,
          changedAt: "2026-08-01T00:00:00Z",
        }),
        transition({
          opportunityId: "o1",
          toStageId: "s1",
          toStageOrder: 1,
          changedAt: "2026-08-04T00:00:00Z",
        }),
      ],
      new Date("2026-08-13T00:00:00Z"),
    );
    expect(result.stages.find((stage) => stage.stageId === "s2")!.advancedCount).toBe(0);
  });

  it("NÃO aponta gargalo com amostra menor que 3 — honestidade exigida pelo §2", () => {
    const result = computeStageAnalytics(
      [
        transition({ opportunityId: "o1", toStageId: "s1", changedAt: "2026-08-01T00:00:00Z" }),
        transition({
          opportunityId: "o1",
          toStageId: "s2",
          toStageOrder: 2,
          changedAt: "2026-08-09T00:00:00Z",
        }),
      ],
      new Date("2026-08-13T00:00:00Z"),
    );
    expect(result.bottleneck).toBeNull();
  });

  it("aponta gargalo quando há amostra, citando a média e o n", () => {
    const rows: StageTransitionLike[] = [];
    for (let index = 0; index < 4; index += 1) {
      rows.push(
        transition({
          opportunityId: `o${index}`,
          toStageId: "s1",
          toStageOrder: 1,
          changedAt: "2026-08-01T00:00:00Z",
        }),
        transition({
          opportunityId: `o${index}`,
          toStageId: "s2",
          toStageOrder: 2,
          changedAt: "2026-08-11T00:00:00Z",
        }),
      );
    }
    const result = computeStageAnalytics(rows, new Date("2026-08-13T00:00:00Z"));
    expect(result.bottleneck?.stageId).toBe("s1");
    expect(result.bottleneck?.reason).toContain("n=4");
  });

  it("série vazia não inventa nada", () => {
    const result = computeStageAnalytics([], NOW);
    expect(result.stages).toEqual([]);
    expect(result.bottleneck).toBeNull();
    expect(result.historySince).toBeNull();
  });
});

describe("severidade de risco", () => {
  const HOJE = NOW.toISOString().slice(0, 10);
  const base = {
    risks: null,
    nextAction: "Ligar amanhã",
    expectedCloseDate: "2026-09-30",
    value: 10_000,
    daysInStage: 3,
    lastContactAt: "2026-08-12T00:00:00Z",
    ownerUserId: "u1",
  };

  it("negócio saudável não entra na lista", () => {
    expect(assessOpportunityRisk(base, NOW, HOJE).severity).toBe("baixo");
  });

  it("sem responsável e com fechamento vencido é crítico", () => {
    const result = assessOpportunityRisk(
      { ...base, ownerUserId: null, expectedCloseDate: "2026-07-01", nextAction: null },
      NOW,
      HOJE,
    );
    expect(result.severity).toBe("critico");
    expect(result.factors.map((f) => f.key)).toContain("sem_responsavel");
    expect(result.factors.map((f) => f.key)).toContain("fechamento_vencido");
  });

  it("sem histórico de etapa, o fator 'parada' simplesmente não entra", () => {
    const result = assessOpportunityRisk({ ...base, daysInStage: null }, NOW, HOJE);
    expect(result.factors.map((f) => f.key)).not.toContain("parada_na_etapa");
  });

  it("cada fator explica a si mesmo em texto (é o que a tela mostra)", () => {
    const result = assessOpportunityRisk({ ...base, daysInStage: 45 }, NOW, HOJE);
    const parada = result.factors.find((f) => f.key === "parada_na_etapa");
    expect(parada?.label).toContain("45 dias");
  });
});
