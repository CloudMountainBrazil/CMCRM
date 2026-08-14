import { describe, expect, it } from "vitest";
import type { AccountHealthMetrics } from "db";
import { assessAccountHealth } from "../../src/modules/account-intelligence/account-health.js";
import { ANALYSIS_GALLERY } from "../../src/modules/ai-analysis/analysis-gallery.js";
import { nextRunAt } from "../../src/modules/ai-analysis/ai-analysis-schedules.service.js";
import { AGENT_CATALOG, getAgentDefinition } from "../../src/modules/ai-agents/agent-catalog.js";

/**
 * Fase 6 do doc 14 — testes das regras que a fase criou.
 *
 * Todas são funções puras de propósito (o veredito de saúde, o catálogo da galeria, o
 * relógio do agendamento): é o que permite testá-las sem banco e, mais importante, é o que
 * permite gravar contador bruto e calcular o veredito na leitura sem duas cópias da regra.
 */

function metrics(overrides: Partial<AccountHealthMetrics> = {}): AccountHealthMetrics {
  return {
    openOpportunities: 2,
    openOpportunitiesValue: 100_000,
    openOpportunitiesWithoutNextAction: 0,
    openOpportunitiesOverdueClose: 0,
    openOpportunitiesStale21d: 0,
    wonOpportunities12m: 1,
    lostOpportunities12m: 0,
    contactsTotal: 4,
    contactsWithDecisionRole: 2,
    contactsHostileWithoutPlan: 0,
    daysSinceLastInteraction: 3,
    registrationIrregular: false,
    hasOwner: true,
    openTasks: 2,
    overdueTasks: 0,
    meetings90d: 2,
    ...overrides,
  };
}

describe("assessAccountHealth — health score determinístico da conta (doc 14 Fase 6)", () => {
  it("conta sem nenhum sinal ruim vale 100 e não inventa fator", () => {
    const verdict = assessAccountHealth(metrics());
    expect(verdict.score).toBe(100);
    expect(verdict.severity).toBe("saudavel");
    expect(verdict.factors).toHaveLength(0);
  });

  it("CNPJ irregular é o maior desconto isolado e aparece com o porquê", () => {
    const verdict = assessAccountHealth(metrics({ registrationIrregular: true }));
    expect(verdict.score).toBe(75);
    const factor = verdict.factors.find((item) => item.key === "cnpj_irregular");
    expect(factor?.impact).toBe(25);
    expect(factor?.label).toContain("Receita");
  });

  it("um único contato e nenhum decisor mapeado somam dois fatores diferentes", () => {
    const verdict = assessAccountHealth(metrics({ contactsTotal: 1, contactsWithDecisionRole: 0 }));
    const keys = verdict.factors.map((factor) => factor.key);
    expect(keys).toContain("contato_unico");
    expect(keys).toContain("sem_decisor_mapeado");
  });

  it("silêncio prolongado pesa mais que silêncio curto", () => {
    const curto = assessAccountHealth(metrics({ daysSinceLastInteraction: 20 }));
    const longo = assessAccountHealth(metrics({ daysSinceLastInteraction: 45 }));
    expect(longo.score).toBeLessThan(curto.score);
    expect(longo.factors.some((factor) => factor.key === "silencio_prolongado")).toBe(true);
  });

  it("o desconto por oportunidades problemáticas satura no teto — 20 negócios parados não zeram a conta", () => {
    const verdict = assessAccountHealth(
      metrics({
        openOpportunitiesStale21d: 20,
        openOpportunitiesOverdueClose: 20,
        openOpportunitiesWithoutNextAction: 20,
      }),
    );
    const opportunityImpact = verdict.factors
      .filter((factor) =>
        ["oportunidade_parada", "fechamento_vencido", "sem_proxima_acao"].includes(factor.key),
      )
      .reduce((sum, factor) => sum + factor.impact, 0);
    expect(opportunityImpact).toBe(30);
  });

  it("score nunca sai da faixa 0-100, mesmo com todos os fatores presentes", () => {
    const verdict = assessAccountHealth(
      metrics({
        registrationIrregular: true,
        contactsTotal: 0,
        contactsWithDecisionRole: 0,
        contactsHostileWithoutPlan: 3,
        hasOwner: false,
        daysSinceLastInteraction: 120,
        openOpportunitiesStale21d: 5,
        openOpportunitiesOverdueClose: 5,
        openOpportunitiesWithoutNextAction: 5,
        overdueTasks: 9,
      }),
    );
    expect(verdict.score).toBeGreaterThanOrEqual(0);
    expect(verdict.score).toBeLessThanOrEqual(100);
    expect(verdict.severity).toBe("critico");
  });

  it("a severidade acompanha as faixas declaradas (>=80 saudável, >=60 atenção, >=40 risco)", () => {
    expect(assessAccountHealth(metrics()).severity).toBe("saudavel");
    // 25 (CNPJ irregular) → 75
    expect(assessAccountHealth(metrics({ registrationIrregular: true })).severity).toBe("atencao");
    // 25 + 12 (contato único) + 12 (sem responsável) = 49 → 51
    expect(
      assessAccountHealth(
        metrics({ registrationIrregular: true, contactsTotal: 1, hasOwner: false }),
      ).severity,
    ).toBe("risco");
  });
});

describe("galeria de análises prontas — nenhum cartão promete o que o agente não tem", () => {
  const analysisAgent = getAgentDefinition("analise-ia");

  it("o agente `analise-ia` existe no catálogo", () => {
    expect(analysisAgent).toBeDefined();
  });

  it.each(ANALYSIS_GALLERY.map((item) => [item.key, item.requiredTools] as const))(
    "cartão '%s' só depende de ferramentas que o agente realmente carrega",
    (_key, requiredTools) => {
      for (const tool of requiredTools) {
        expect(analysisAgent?.tools).toContain(tool);
      }
    },
  );

  it("todo cartão tem pedido em linguagem natural não vazio", () => {
    for (const item of ANALYSIS_GALLERY) {
      expect(item.prompt.length).toBeGreaterThan(30);
    }
  });
});

describe("tools da Fase 6 no catálogo dos agentes", () => {
  it("`inteligencia-conta` enxerga reuniões, tarefas, propostas e documentos", () => {
    const definition = getAgentDefinition("inteligencia-conta");
    expect(definition?.tools).toEqual(
      expect.arrayContaining([
        "list_company_meetings",
        "list_company_tasks",
        "list_company_proposals",
        "search_company_documents",
      ]),
    );
  });

  it("`query_top_accounts` é tratada como agregado org-wide (exige permissão de relatório)", async () => {
    const { ORG_WIDE_TOOLS, agentReadsOrgWideData } =
      await import("../../src/modules/ai-agents/agent-catalog.js");
    expect(ORG_WIDE_TOOLS.has("query_top_accounts")).toBe(true);
    const analysis = AGENT_CATALOG.find((agent) => agent.key === "analise-ia")!;
    expect(agentReadsOrgWideData(analysis)).toBe(true);
  });

  it("`inteligencia-conta` NÃO lê agregado org-wide — só a conta alvo", () => {
    const definition = getAgentDefinition("inteligencia-conta")!;
    expect(definition.tools.some((tool) => tool.startsWith("query_"))).toBe(false);
  });
});

describe("nextRunAt — relógio do agendamento de análises", () => {
  const from = new Date("2026-08-13T15:00:00.000Z");

  it("diária cai no próximo dia às 09:00 UTC", () => {
    expect(nextRunAt("diaria", from).toISOString()).toBe("2026-08-14T09:00:00.000Z");
  });

  it("semanal cai sete dias depois, no mesmo horário", () => {
    expect(nextRunAt("semanal", from).toISOString()).toBe("2026-08-20T09:00:00.000Z");
  });

  it("mensal cai no mês seguinte, no mesmo horário", () => {
    expect(nextRunAt("mensal", from).toISOString()).toBe("2026-09-14T09:00:00.000Z");
  });

  it("nunca devolve um horário no passado", () => {
    const early = new Date("2026-08-13T03:00:00.000Z");
    expect(nextRunAt("diaria", early).getTime()).toBeGreaterThan(early.getTime());
  });
});
