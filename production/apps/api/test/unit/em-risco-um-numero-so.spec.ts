import { describe, expect, it } from "vitest";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";

/** Visão geral e aba de risco dos Relatórios (e Oportunidades, que lê a aba) contam o MESMO. */
describe("em risco: um número só", () => {
  const aberta = {
    id: "o1",
    name: "Negócio",
    status: "aberta",
    stageType: "aberta",
    stageId: "s1",
    stageName: "Proposta",
    value: "1000",
    currency: "BRL",
    risks: [],
    nextAction: "Ligar",
    // vencida: a regra antiga de 2 sinais não via; o motor vê
    expectedCloseDate: "2020-01-01",
    lastContactAt: null,
    ownerUserId: "u1",
    ownerName: "Ana",
  };
  const lista = async () => [];
  const servico = new (AnalyticsService as unknown as new (...deps: unknown[]) => AnalyticsService)(
    {
      list: async () => [aberta],
      listStageTransitions: lista,
      fusoDaOrganizacao: async () => "America/Sao_Paulo",
    },
    { list: lista },
    { list: lista },
    { list: lista },
    { list: lista },
    { listUsers: lista },
    { list: lista },
    { list: lista },
    { list: lista },
    {},
    {},
    {},
  );
  const contexto = { organizationId: "org" } as never;

  it("a visão geral conta o que a lista de risco lista", async () => {
    const visao = await servico.pipelineOverview(contexto, "ana@exemplo.invalid");
    const risco = await servico.pipelineRisk(contexto, "ana@exemplo.invalid");
    expect(risco.items).toHaveLength(1);
    expect(visao.riskyOpportunitiesCount).toBe(1);
  });
});
