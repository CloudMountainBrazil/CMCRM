import { afterAll, describe, expect, it, vi } from "vitest";
import { TodayOverviewService } from "../../src/modules/today/today-overview.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * **Fase 1 do doc 19, entregável 5 — cada bloco do Meu Dia carrega e falha sozinho.**
 *
 * O achado A06 do §3: o 500 corrigido no primeiro commit da Fase 0 (cálculo de saúde de conta)
 * apagava aprovações, pipeline, agenda e equipe **de uma vez**, porque o agregador montava a
 * resposta inteira num `Promise.all` — uma rejeição em qualquer fonte derrubava tudo.
 *
 * A decisão da Fase 6 do doc 14 (uma requisição só) continua valendo. O que estes testes
 * provam é que a falha passou a ser do BLOCO: a fonte quebrada some, o bloco dela diz o que
 * faltou, e todo o resto chega com dado real.
 *
 * ⚠ Os testes injetam a falha de verdade (a dependência rejeita), em vez de simular o efeito.
 */
describe("TodayOverviewService — resiliência por bloco (doc 19 Fase 1)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  /** Dependências que devolvem vazio; cada teste quebra UMA delas de propósito. */
  function buildService(overrides: Record<string, unknown> = {}) {
    const stubs: Record<string, unknown> = {
      today: {
        getMetrics: vi.fn().mockResolvedValue({
          pipelineOwned: {
            value: 1000,
            currency: "BRL",
            trend: "positivo",
            sparkline: [1, 2],
            funnel: [],
          },
          avgResponseTimeHours: { value: 2, trend: "positivo", sparkline: [] },
          aiRecommendationApprovalRate: { value: 80, trend: "positivo", sparkline: [] },
          stakeholderCoverage: { coveredCount: 1, totalCount: 2 },
          generatedAt: new Date().toISOString(),
        }),
        getRecommendations: vi.fn().mockResolvedValue([]),
      },
      preferences: { get: vi.fn().mockResolvedValue({ hiddenBlocks: [] }) },
      briefing: {
        get: vi.fn().mockResolvedValue({
          lines: ["linha real"],
          status: "concluido",
          generatedAt: new Date().toISOString(),
          runId: null,
          errorMessage: null,
        }),
      },
      approvals: { list: vi.fn().mockResolvedValue([]) },
      tasks: {
        listMyDay: vi
          .fn()
          .mockResolvedValue({ overdue: [], dueToday: [], generatedAt: new Date().toISOString() }),
      },
      meetings: { listToday: vi.fn().mockResolvedValue([]) },
      calendar: { list: vi.fn().mockResolvedValue([]) },
      communications: { list: vi.fn().mockResolvedValue([]) },
      leads: { list: vi.fn().mockResolvedValue([]) },
      analytics: { forecast: vi.fn().mockResolvedValue([]) },
      opportunityMessaging: { listPendingForToday: vi.fn().mockResolvedValue([]) },
      ...overrides,
    };
    return new TodayOverviewService(
      getAppDb(),
      stubs.today as never,
      stubs.preferences as never,
      stubs.briefing as never,
      stubs.approvals as never,
      stubs.tasks as never,
      stubs.meetings as never,
      stubs.calendar as never,
      stubs.communications as never,
      stubs.leads as never,
      stubs.analytics as never,
      stubs.opportunityMessaging as never,
    );
  }

  it("aprovações quebradas: a central de pendências diz o que faltou e TODOS os outros blocos chegam com dado real", async () => {
    const org = await createSyntheticOrg("fase01-doc19-pendencias");
    const user = await createSyntheticUser(org, "user@fase01-doc19-pendencias.test");
    const service = buildService({
      approvals: {
        list: vi.fn().mockRejectedValue(new Error("500 real vindo do serviço de aprovações")),
      },
    });

    const overview = await service.getOverview(tenantOf(org, user), user.email);

    // O bloco que dependia da fonte quebrada: vazio, e DIZENDO que está vazio por falha.
    expect(overview.pending.approvals).toEqual([]);
    expect(overview.blockErrors.pendencias).toContain("as aprovações");

    // Os outros continuam — é exatamente isto que o 500 da Fase 0 destruía.
    expect(overview.blockErrors.painel_comercial).toBeUndefined();
    expect(overview.blockErrors.briefing).toBeUndefined();
    expect(overview.blockErrors.agenda).toBeUndefined();
    expect(overview.commercial.pipelineOwned.value).toBe(1000);
    expect(overview.briefing.lines).toEqual(["linha real"]);
    expect(overview.generatedAt).toBeTruthy();

    await deleteSyntheticOrg(org.id);
  });

  it("indicadores comerciais quebrados: só o painel comercial reclama, e ele volta zerado SEM série inventada", async () => {
    const org = await createSyntheticOrg("fase01-doc19-comercial");
    const user = await createSyntheticUser(org, "user@fase01-doc19-comercial.test");
    const service = buildService({
      today: {
        getMetrics: vi.fn().mockRejectedValue(new Error("falha real ao apurar métricas")),
        getRecommendations: vi.fn().mockResolvedValue([]),
      },
    });

    const overview = await service.getOverview(tenantOf(org, user), user.email);

    expect(overview.blockErrors.painel_comercial).toContain("os indicadores comerciais");
    expect(overview.commercial.pipelineOwned.value).toBe(0);
    // Meia série é pior que série nenhuma: o desenho afirmaria uma tendência não apurada.
    expect(overview.commercial.pipelineOwned.sparkline).toEqual([]);
    expect(overview.blockErrors.pendencias).toBeUndefined();
    expect(overview.blockErrors.agenda).toBeUndefined();

    await deleteSyntheticOrg(org.id);
  });

  it("uma fonte que alimenta DOIS blocos marca os dois, e o resto passa", async () => {
    const org = await createSyntheticOrg("fase01-doc19-tarefas");
    const user = await createSyntheticUser(org, "user@fase01-doc19-tarefas.test");
    const service = buildService({
      tasks: { listMyDay: vi.fn().mockRejectedValue(new Error("falha real ao ler tarefas")) },
    });

    const overview = await service.getOverview(tenantOf(org, user), user.email);

    // `listMyDay` é ao mesmo tempo as tarefas vencidas da central e a lista da agenda.
    expect(overview.blockErrors.pendencias).toContain("as tarefas do seu dia");
    expect(overview.blockErrors.agenda).toContain("as tarefas do seu dia");
    expect(overview.pending.overdueTasks).toEqual([]);
    expect(overview.agenda.tasks).toEqual([]);
    expect(overview.blockErrors.painel_comercial).toBeUndefined();
    expect(overview.commercial.pipelineOwned.value).toBe(1000);

    await deleteSyntheticOrg(org.id);
  });

  it("sem falha nenhuma, `blockErrors` chega vazio (a tela não mostra aviso de erro à toa)", async () => {
    const org = await createSyntheticOrg("fase01-doc19-ok");
    const user = await createSyntheticUser(org, "user@fase01-doc19-ok.test");
    const service = buildService();

    const overview = await service.getOverview(tenantOf(org, user), user.email);

    expect(overview.blockErrors).toEqual({});

    await deleteSyntheticOrg(org.id);
  });

  it("a mensagem de erro do bloco NÃO vaza a mensagem interna da exceção", async () => {
    const org = await createSyntheticOrg("fase01-doc19-vazamento");
    const user = await createSyntheticUser(org, "user@fase01-doc19-vazamento.test");
    const service = buildService({
      leads: {
        list: vi
          .fn()
          .mockRejectedValue(
            new Error('select "leads".* from "leads" where tenant = $1 — permission denied'),
          ),
      },
    });

    const overview = await service.getOverview(tenantOf(org, user), user.email);

    expect(overview.blockErrors.pendencias).toContain("os leads em revisão");
    expect(overview.blockErrors.pendencias).not.toContain("permission denied");
    expect(overview.blockErrors.pendencias).not.toContain("select");

    await deleteSyntheticOrg(org.id);
  });
});
