import { describe, expect, it } from "vitest";
import { DEFAULT_SCENARIO_ID, listScenarios, resolveSnapshot } from "./index";

describe("motor de cenários — doc 05 §7", () => {
  it("registra exatamente os 16 cenários, numerados de 1 a 16 sem lacunas", () => {
    // 16, não 15 (doc 05 §7): a Fase 6 (Meu Dia) acrescentou o cenário
    // "dia-concluido" para o estado obrigatório "tudo concluído" (doc 05
    // §13) — não há como reproduzi-lo a partir de nenhum dos 15 originais
    // sem uma transformação de dados própria. Doc 05 §7/doc 08 item 6
    // precisam ser atualizados para refletir a contagem de 16.
    const scenarios = listScenarios();
    expect(scenarios).toHaveLength(16);
    expect(scenarios.map((scenario) => scenario.number)).toEqual(Array.from({ length: 16 }, (_, index) => index + 1));
  });

  it("todo cenário tem label e descrição não vazias", () => {
    for (const scenario of listScenarios()) {
      expect(scenario.label.length, scenario.id).toBeGreaterThan(0);
      expect(scenario.description.length, scenario.id).toBeGreaterThan(0);
    }
  });

  it('o cenário padrão é "operacao-saudavel" (cenário 3)', () => {
    expect(DEFAULT_SCENARIO_ID).toBe("operacao-saudavel");
  });

  it("todo cenário resolve sem lançar exceção e devolve um snapshot com as listas esperadas", () => {
    for (const scenario of listScenarios()) {
      const snapshot = resolveSnapshot(scenario.id);
      expect(snapshot.organization, scenario.id).toBeDefined();
      expect(Array.isArray(snapshot.companies), scenario.id).toBe(true);
      expect(Array.isArray(snapshot.opportunities), scenario.id).toBe(true);
    }
  });

  it('"org-nova" zera dados comerciais (incl. tarefas e recomendações) e desconecta integrações', () => {
    const snapshot = resolveSnapshot("org-nova");
    expect(snapshot.organization.status).toBe("em-configuracao");
    expect(snapshot.companies).toHaveLength(0);
    expect(snapshot.opportunities).toHaveLength(0);
    // Tarefas/recomendações referenciam empresas — sem isso, "org-nova"
    // mostraria tarefas para empresas inexistentes (achado real da Fase 6).
    expect(snapshot.tasks).toHaveLength(0);
    expect(snapshot.recommendations).toHaveLength(0);
    expect(snapshot.integrations.every((integration) => integration.status === "desconectada")).toBe(true);
  });

  it('"sem-registros" zera empresas, oportunidades, comunicações, tarefas e recomendações sem alterar a organização', () => {
    const snapshot = resolveSnapshot("sem-registros");
    expect(snapshot.companies).toHaveLength(0);
    expect(snapshot.opportunities).toHaveLength(0);
    expect(snapshot.communications).toHaveLength(0);
    expect(snapshot.tasks).toHaveLength(0);
    expect(snapshot.recommendations).toHaveLength(0);
    expect(snapshot.organization.status).toBe("ativa");
  });

  it('"muitos-registros" adiciona um volume grande e determinístico de empresas/oportunidades', () => {
    const first = resolveSnapshot("muitos-registros");
    const second = resolveSnapshot("muitos-registros");
    expect(first.companies.length).toBeGreaterThan(100);
    expect(first.opportunities.length).toBeGreaterThan(100);
    // determinístico: duas resoluções do mesmo cenário produzem os mesmos ids gerados.
    expect(first.companies.map((company) => company.id)).toEqual(second.companies.map((company) => company.id));
  });

  it('"integracao-desconectada" desconecta só o WhatsApp, mantendo o status base das demais integrações', () => {
    // Comparação contra o baseline (não contra "conectada" fixo): a Fase 11
    // estendeu `integrations` de 3 para 6 entradas, e nem todas partem
    // conectadas por padrão (Microsoft 365 e Econodata são "desconectada"
    // no próprio wireframe, "Não configurado") — o teste original assumia
    // que todas as integrações fora do WhatsApp começavam conectadas.
    const snapshot = resolveSnapshot("integracao-desconectada");
    const base = resolveSnapshot("operacao-saudavel");
    const whatsapp = snapshot.integrations.find((integration) => integration.id === "integration-whatsapp");
    expect(whatsapp?.status).toBe("desconectada");
    for (const integration of snapshot.integrations) {
      if (integration.id === "integration-whatsapp") continue;
      const baseline = base.integrations.find((candidate) => candidate.id === integration.id);
      expect(integration.status).toBe(baseline?.status);
    }
  });

  it('"ia-indisponivel" marca a IA como indisponível', () => {
    expect(resolveSnapshot("ia-indisponivel").aiAvailability.available).toBe(false);
  });

  it('"orcamento-ia-atingido" atinge o limite do orçamento de IA', () => {
    const snapshot = resolveSnapshot("orcamento-ia-atingido");
    expect(snapshot.aiBudget.limitReached).toBe(true);
    expect(snapshot.aiBudget.used).toBeGreaterThanOrEqual(snapshot.aiBudget.limit);
  });

  it.each([
    ["usuario-executivo", "user-alvaro", "executivo"],
    ["usuario-gestor", "user-renata", "gestor"],
    ["usuario-visualizador", "user-camila", "visualizador"],
  ] as const)('"%s" define a sessão como %s com papel %s', (scenarioId, expectedUserId, expectedRole) => {
    const snapshot = resolveSnapshot(scenarioId);
    expect(snapshot.session.currentUserId).toBe(expectedUserId);
    expect(snapshot.session.role).toBe(expectedRole);
  });

  it('"dados-ambiguos" popula candidatos ambíguos no lead desconhecido', () => {
    const snapshot = resolveSnapshot("dados-ambiguos");
    const lead = snapshot.leads.find((candidate) => candidate.id === "lead-whatsapp-desconhecido");
    expect(lead?.ambiguousMatches?.length).toBeGreaterThanOrEqual(2);
  });

  it('"aprovacao-parcial" deixa a aprovação de desconto com status parcial e um item aprovado', () => {
    const snapshot = resolveSnapshot("aprovacao-parcial");
    const approval = snapshot.approvals.find((candidate) => candidate.id === "approval-desconto-nova-rota");
    expect(approval?.status).toBe("parcial");
    expect(approval?.items.some((item) => item.status === "aprovado")).toBe(true);
    expect(approval?.items.some((item) => item.status === "pendente")).toBe(true);
  });

  it('"conflito-edicao" anexa um conflito à oportunidade Expansão Data Center', () => {
    const snapshot = resolveSnapshot("conflito-edicao");
    const opportunity = snapshot.opportunities.find((candidate) => candidate.id === "opp-expansao-datacenter");
    expect(opportunity?.conflict).toBeDefined();
  });

  it('"mobile" não transforma os dados — mesmo conteúdo do cenário "operacao-saudavel"', () => {
    const mobile = resolveSnapshot("mobile");
    const healthy = resolveSnapshot("operacao-saudavel");
    expect(mobile.companies).toEqual(healthy.companies);
    expect(mobile.opportunities).toEqual(healthy.opportunities);
  });

  it('"dia-concluido" zera recomendações, conclui todas as tarefas e a Atlas já foi processada', () => {
    const snapshot = resolveSnapshot("dia-concluido");
    expect(snapshot.recommendations).toHaveLength(0);
    expect(snapshot.tasks.every((task) => task.status === "concluida")).toBe(true);
    expect(snapshot.communications.some((communication) => communication.status === "aguardando-resposta")).toBe(false);
    const atlasMeeting = snapshot.meetings.find((meeting) => meeting.id === "meeting-atlas-revisao-proposta");
    expect(atlasMeeting?.status).toBe("processada");
    const forecastMeeting = snapshot.meetings.find((meeting) => meeting.id === "meeting-forecast-interno");
    expect(forecastMeeting?.status).toBe("agendada");
  });
});
