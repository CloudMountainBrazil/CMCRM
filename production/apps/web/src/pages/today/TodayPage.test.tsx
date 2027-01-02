import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TodayOverviewDto } from "../../api/today.js";
import { renderWithPageChrome } from "../../shell/renderWithPageChrome.js";
import { computeTodayGridSpans } from "./ui.js";

const navigateMock = vi.fn();

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const { getTodayOverviewMock, decideApprovalItemMock, saveMyDayPreferencesMock } = vi.hoisted(
  () => ({
    getTodayOverviewMock: vi.fn(),
    decideApprovalItemMock: vi.fn(),
    saveMyDayPreferencesMock: vi.fn(),
  }),
);

/** CRM-AUD: o Meu Dia lê a sessão (permissões) — aqui, um perfil que escreve. */
vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useUsuarioDaSessao: () => ({
      user: {
        id: "u1",
        name: "U",
        email: "u@x",
        role: "member",
        phone: null,
        jobTitle: null,
        capabilities: ["business.write", "reports.view"],
      },
      loading: false,
      erro: null,
    }),
  };
});

vi.mock("../../api/today.js", () => ({
  getTodayOverview: getTodayOverviewMock,
  getDigestPreferences: vi.fn().mockResolvedValue({
    digestEnabled: false,
    digestChannel: null,
    channelAvailability: { email: true },
  }),
  saveDigestPreferences: vi.fn(),
  saveMyDayPreferences: saveMyDayPreferencesMock,
  generateDailyBriefing: vi.fn(),
}));

vi.mock("../../api/approvals.js", () => ({
  decideApprovalItem: decideApprovalItemMock,
}));

const { TodayPage } = await import("./TodayPage.js");

/**
 * Fase 2 (doc 18 §2 item 2): baseline de comportamento de `TodayPage` (cc83, maior função do
 * app) ANTES de decompor os 7 blocos em subcomponentes — cobre os 7 blocos, a interação de
 * aprovação/rejeição (que recarrega os dados) e a personalização de blocos (que persiste e
 * some a seção). Roda de novo, sem alterar nenhuma asserção, depois da decomposição.
 */
function buildOverview(overrides: Partial<TodayOverviewDto> = {}): TodayOverviewDto {
  return {
    role: { userId: "u1", isManager: true, profileSlug: "gestor-comercial", teamMemberCount: 4 },
    preferences: { hiddenBlocks: [] },
    pending: {
      approvals: [
        {
          id: "appr-1",
          category: "comerciais",
          categoryLabel: "Comerciais",
          subject: "Desconto de 15% — Empresa Azul",
          pendingItems: 1,
          totalItems: 1,
          deadlineAt: "2026-08-10T12:00:00.000Z",
          overdue: true,
          requiredTierLevel: 2,
          currentTierLevel: 1,
          requestedByUserName: "Ana Vendas",
          relatedOpportunityId: "opp-1",
          createdAt: "2026-08-09T12:00:00.000Z",
          items: [{ id: "item-1", label: "Aprovar desconto de 15%", status: "pendente" }],
        },
      ],
      aiRecommendations: [
        {
          approvalId: "appr-2",
          itemId: "item-2",
          title: "Enviar proposta para Empresa Verde",
          reason: "Lead qualificado há 3 dias sem contato",
          agentKey: "qualidade-crm",
          confidence: 0.82,
          actionLabel: "Aprovar envio",
          relatedOpportunityId: null,
          relatedOpportunityName: null,
          relatedLeadId: "lead-1",
          relatedLeadName: "Empresa Verde",
          createdAt: "2026-08-15T09:00:00.000Z",
        },
      ],
      overdueTasks: [
        {
          id: "task-1",
          title: "Ligar para cliente X",
          dueAt: "2026-08-14T12:00:00.000Z",
          priority: "alta",
          companyId: "c1",
        },
      ],
      overdueClosings: [
        {
          id: "opp-3",
          name: "Oportunidade Atrasada",
          value: 250_000,
          expectedCloseDate: "2026-08-10T00:00:00.000Z",
          daysOverdue: 5,
        },
      ],
      waitingCommunications: [
        {
          id: "comm-1",
          channel: "whatsapp",
          contactName: "Carlos Comprador",
          lastMessageAt: "2026-08-13T12:00:00.000Z",
        },
      ],
      pendingOpportunityMessages: [],
      ambiguousLeads: [{ id: "lead-2", contactName: "Lead sem nome", matches: 2 }],
    },
    commercial: {
      pipelineOwned: {
        value: 1_250_000,
        deltaPct: 12,
        trend: "positivo",
        sparkline: [1, 2, 3],
        currency: "BRL",
        funnel: [{ stageId: "s1", key: "novo-lead", label: "Novo lead", count: 3, value: 400_000 }],
      },
      avgResponseTimeHours: { value: 2.5, deltaPct: -8, trend: "positivo", sparkline: [3, 2, 2] },
      aiRecommendationApprovalRate: {
        value: 76,
        deltaPts: 4,
        trend: "positivo",
        sparkline: [70, 74, 76],
      },
      stakeholderCoverage: { coveredCount: 5, totalCount: 8 },
      generatedAt: "2026-08-15T09:00:00.000Z",
      originDistribution: [{ key: "indicacao", label: "Indicação", value: 6 }],
      monthTarget: {
        label: "Receita ganha",
        targetValue: 1_500_000,
        actualValue: 900_000,
        attainmentRatio: 0.6,
        status: "no_caminho",
        unit: "BRL",
      },
    },
    briefing: {
      lines: ["Foco em 3 oportunidades com fechamento previsto esta semana."],
      status: "concluido",
      generatedAt: "2026-08-15T07:00:00.000Z",
      runId: "run-1",
      errorMessage: null,
    },
    focus: {
      opportunities: [
        {
          id: "opp-4",
          name: "Oportunidade em Risco",
          value: 300_000,
          severity: "alto",
          why: ["Sem contato há 10 dias"],
        },
      ],
      accountsAtRisk: [
        {
          companyId: "c2",
          name: "Empresa Vermelha",
          score: 42,
          severity: "risco",
          previousScore: 55,
          delta: -13,
          capturedOn: "2026-08-14",
          previousCapturedOn: "2026-08-07",
          topFactor: "Queda de engajamento em e-mail",
        },
      ],
      riskSeriesIncomplete: false,
    },
    personalTargets: [
      {
        id: "target-1",
        label: "Ligações da semana",
        metricLabel: "Ligações",
        unit: "count",
        targetValue: 20,
        actualValue: 12,
        attainmentRatio: 0.6,
        status: "no_caminho",
      },
    ],
    agenda: {
      meetings: [
        {
          id: "m1",
          title: "Reunião com Empresa Azul",
          scheduledAt: "2026-08-15T14:00:00.000Z",
          status: "agendada",
        },
      ],
      calendarEvents: [
        {
          id: "e1",
          title: "Bloqueio agenda",
          startsAt: "2026-08-15T16:00:00.000Z",
          endsAt: null,
          allDay: false,
        },
      ],
      tasks: [
        {
          id: "task-2",
          title: "Enviar proposta",
          dueAt: "2026-08-15T18:00:00.000Z",
          status: "aberta",
          priority: "media",
        },
      ],
    },
    team: {
      ranking: [
        {
          userId: "u2",
          name: "Bruno Vendas",
          openValue: 500_000,
          wonValue12m: 2_000_000,
          openCount: 4,
        },
      ],
      interventions: [{ userId: "u3", name: "Carla Vendas", reason: "3 fechamentos atrasados" }],
    },
    blockErrors: {},
    generatedAt: "2026-08-15T09:00:00.000Z",
    ...overrides,
  };
}

describe("TodayPage", () => {
  beforeEach(() => {
    navigateMock.mockClear();
    decideApprovalItemMock.mockReset().mockResolvedValue(undefined);
    saveMyDayPreferencesMock.mockReset().mockResolvedValue({ hiddenBlocks: [] });
    getTodayOverviewMock.mockReset().mockResolvedValue(buildOverview());
  });

  it("LOTE25: a divergência de CBS/IBS conta no total, no contador CMPCP e aparece por escrito", async () => {
    const base = buildOverview();
    getTodayOverviewMock.mockResolvedValue({
      ...base,
      pending: {
        ...base.pending,
        cmpcpDivergences: [
          {
            id: "prop-1",
            opportunityId: "opp-1",
            opportunityName: "Negócio que não fecha",
            version: 2,
            text: "Proposta v2 do CMPCP: a soma não fecha.",
          },
        ],
      },
    });
    renderWithPageChrome(<TodayPage />);
    expect(await screen.findByText("6 itens esperam por você")).toBeInTheDocument();
    const contador = screen.getByRole("button", { name: /CMPCP/ });
    expect(contador).toHaveTextContent("1");
    await userEvent.setup().click(contador);
    expect(screen.getByText("Proposta v2 do CMPCP: a soma não fecha.")).toBeInTheDocument();
  });

  it("modo foco deixa pendências, briefing e agenda, e sai pelo mesmo botão", async () => {
    renderWithPageChrome(<TodayPage />);
    const usuario = userEvent.setup();
    await usuario.click(await screen.findByRole("button", { name: "Modo foco" }));
    expect(screen.getByText("Central de pendências")).toBeInTheDocument();
    expect(screen.getByText("Briefing do dia")).toBeInTheDocument();
    expect(screen.getByText("Agenda e tarefas")).toBeInTheDocument();
    expect(screen.queryByText("Painel comercial")).not.toBeInTheDocument();
    expect(screen.queryByText("Equipe")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Sair do foco" }));
    expect(screen.getByText("Painel comercial")).toBeInTheDocument();
  });

  it("renderiza os 7 blocos com dado real (central de pendências sempre visível + os 6 opcionais)", async () => {
    renderWithPageChrome(<TodayPage />);

    await waitFor(() => expect(screen.getByText("Central de pendências")).toBeInTheDocument());

    expect(screen.getByText("5 itens esperam por você")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Aprovações/ })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: /Recomendações de IA/ })).toHaveTextContent("1");

    expect(screen.getByText("Painel comercial")).toBeInTheDocument();
    expect(screen.getByText("R$ 1,25 mi")).toBeInTheDocument();

    expect(screen.getByText("Briefing do dia")).toBeInTheDocument();
    expect(
      screen.getByText("Foco em 3 oportunidades com fechamento previsto esta semana.", {
        exact: false,
      }),
    ).toBeInTheDocument();

    expect(screen.getByText("Foco e contas em risco")).toBeInTheDocument();
    expect(screen.getByText("Oportunidade em Risco")).toBeInTheDocument();
    expect(screen.getByText("Empresa Vermelha")).toBeInTheDocument();

    expect(screen.getByText("Minhas metas")).toBeInTheDocument();
    expect(screen.getByText("Ligações da semana")).toBeInTheDocument();

    expect(screen.getByText("Agenda e tarefas")).toBeInTheDocument();
    expect(screen.getByText("Reunião com Empresa Azul", { exact: false })).toBeInTheDocument();

    expect(screen.getByText("Equipe")).toBeInTheDocument();
    expect(screen.getByText("Bruno Vendas", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Carla Vendas")).toBeInTheDocument();
  });

  it("o pedido da própria pessoa não é pendência dela: diz com quem está e não conta", async () => {
    const base = buildOverview();
    getTodayOverviewMock.mockReset().mockResolvedValue(
      buildOverview({
        pending: {
          ...base.pending,
          approvals: [{ ...base.pending.approvals[0]!, aguardandoDe: "Mariana Costa" }],
        },
      }),
    );
    renderWithPageChrome(<TodayPage />);
    expect(await screen.findByText(/aguardando decisão de Mariana Costa/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aprovações/ })).toHaveTextContent("0");
  });

  it('com próximo passo já definido, o botão diz "Ver ação"', async () => {
    const base = buildOverview();
    getTodayOverviewMock.mockReset().mockResolvedValue(
      buildOverview({
        focus: {
          ...base.focus,
          opportunities: [{ ...base.focus.opportunities[0]!, hasNextAction: true }],
        },
      }),
    );
    renderWithPageChrome(<TodayPage />);
    expect(await screen.findByRole("button", { name: /^Ver ação —/ })).toBeInTheDocument();
  });

  it('evento de dia inteiro mostra "Dia inteiro" em vez de hora — achado medido 13/10', async () => {
    getTodayOverviewMock.mockReset().mockResolvedValue(
      buildOverview({
        agenda: {
          meetings: [],
          calendarEvents: [
            {
              id: "e2",
              title: "Visita técnica",
              startsAt: "2026-08-15T00:00:00.000Z",
              endsAt: null,
              allDay: true,
            },
          ],
          tasks: [],
        },
      }),
    );

    renderWithPageChrome(<TodayPage />);

    await waitFor(() =>
      expect(screen.getByText("Dia inteiro · Visita técnica")).toBeInTheDocument(),
    );
  });

  it("colore a conta em risco pela faixa de saúde (severity), não pelo sinal da variação do dia — A-03", async () => {
    getTodayOverviewMock.mockReset().mockResolvedValue(
      buildOverview({
        focus: {
          opportunities: [],
          riskSeriesIncomplete: true,
          accountsAtRisk: [
            {
              companyId: "c-risco-47",
              name: "Empresa Risco 47",
              score: 47,
              severity: "risco",
              previousScore: 45,
              // Variação POSITIVA (subiu 2 pontos no dia) numa conta que ainda está na lista
              // por ser uma das piores em saúde atual (fallback "sem série comparável ainda").
              // Antes da correção, o indicador seguia o SINAL da variação e aparecia verde.
              delta: 2,
              capturedOn: "2026-09-29",
              previousCapturedOn: "2026-09-28",
              topFactor: "Silêncio da conta",
            },
          ],
        },
      }),
    );
    renderWithPageChrome(<TodayPage />);

    await waitFor(() => expect(screen.getByText("Empresa Risco 47")).toBeInTheDocument());

    const indicador = screen.getByTitle("Risco — 47 de 100");
    expect(indicador.className).toContain("text-danger");
    expect(indicador.className).not.toContain("text-success");
  });

  /**
   * Feedback F1 (2a rodada): a coluna de contas em risco so cabia 5 itens na linha — e a
   * quinta conta nunca era a pior. Agora mostra no maximo 3 e o link do cabecalho leva o
   * total, pra ninguem perder dado nenhum, so um clique a mais.
   */
  it("mostra no máximo 3 contas em risco e o link leva o total quando há mais", async () => {
    getTodayOverviewMock.mockReset().mockResolvedValue(
      buildOverview({
        focus: {
          opportunities: [],
          riskSeriesIncomplete: false,
          accountsAtRisk: Array.from({ length: 5 }, (_, index) => ({
            companyId: `conta-${index + 1}`,
            name: `Conta ${index + 1}`,
            score: 40,
            severity: "risco",
            previousScore: 40,
            delta: 0,
            capturedOn: "2026-09-29",
            previousCapturedOn: "2026-09-28",
            topFactor: "Conta sem decisor mapeado",
          })),
        },
      }),
    );
    renderWithPageChrome(<TodayPage />);

    await waitFor(() => expect(screen.getByText("Conta 1")).toBeInTheDocument());
    expect(screen.getByText("Conta 3")).toBeInTheDocument();
    expect(screen.queryByText("Conta 4")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver contas (5)" })).toBeInTheDocument();
  });

  it("contador de pendência abre a lista correspondente e o cabeçalho leva à fila própria", async () => {
    const user = userEvent.setup();
    renderWithPageChrome(<TodayPage />);
    await waitFor(() => expect(screen.getByText("Central de pendências")).toBeInTheDocument());

    expect(screen.getByRole("button", { name: /Aprovações/ })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "Fila de aprovações" })).toBeInTheDocument();

    expect(screen.queryByText("Ligar para cliente X")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Tarefas vencidas/ }));
    expect(screen.getByText("Ligar para cliente X")).toBeInTheDocument();
  });

  it("botão de ação do foco do dia navega para a oportunidade 360", async () => {
    const user = userEvent.setup();
    renderWithPageChrome(<TodayPage />);
    await waitFor(() => expect(screen.getByText("Oportunidade em Risco")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Definir ação — Oportunidade em Risco" }));
    expect(navigateMock).toHaveBeenCalledWith({
      to: "/app/opportunities/$opportunityId",
      params: { opportunityId: "opp-4" },
      search: { acao: true },
    });
  });

  it("desmarcar um bloco na personalização esconde a seção e persiste a preferência", async () => {
    const user = userEvent.setup();
    renderWithPageChrome(<TodayPage />);
    await waitFor(() => expect(screen.getByText("Central de pendências")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Personalizar blocos" }));
    const checkbox = screen.getByRole("checkbox", { name: "Painel comercial" });
    expect(checkbox).toBeChecked();

    await user.click(checkbox);

    await waitFor(() => expect(saveMyDayPreferencesMock).toHaveBeenCalled());
    expect(saveMyDayPreferencesMock.mock.calls[0]![0]).toContain("painel_comercial");
    await waitFor(() => expect(screen.queryByText("R$ 1,25 mi")).not.toBeInTheDocument());
  });

  /**
   * Fase 1 do doc 19, entregável 5 (achado A06 do §3). O 500 do cálculo de saúde de conta
   * apagava aprovações, pipeline, agenda e equipe de uma vez. Agora o bloco que falhou diz o
   * que faltou e **os outros continuam** — provado aqui do lado da tela, e do lado do
   * agregador em `apps/api/test/unit/today-overview-resilience.spec.ts`.
   */
  it("um bloco com erro mostra o próprio aviso e não derruba os outros", async () => {
    getTodayOverviewMock.mockReset().mockResolvedValue(
      buildOverview({
        focus: { opportunities: [], accountsAtRisk: [], riskSeriesIncomplete: false },
        blockErrors: { foco: "Não foi possível carregar as contas em risco." },
      }),
    );
    renderWithPageChrome(<TodayPage />);

    await waitFor(() => expect(screen.getByText("Central de pendências")).toBeInTheDocument());

    // O bloco que falhou diz isso, com semântica de alerta.
    expect(screen.getByText("Não foi possível carregar as contas em risco.")).toBeInTheDocument();

    // E todo o resto continua com dado real — inclusive os blocos que o 500 antigo apagava.
    expect(screen.getByText("5 itens esperam por você")).toBeInTheDocument();
    expect(screen.getByText("R$ 1,25 mi")).toBeInTheDocument();
    expect(screen.getByText("Agenda e tarefas")).toBeInTheDocument();
    expect(screen.getByText("Carla Vendas")).toBeInTheDocument();
  });

  /** A preferência de layout não é bloco: o aviso dela vai para o topo da tela. */
  it("falha de preferência avisa no topo e a tela continua no layout padrão", async () => {
    getTodayOverviewMock.mockReset().mockResolvedValue(
      buildOverview({
        blockErrors: { preferencias: "Não foi possível carregar suas preferências de layout." },
      }),
    );
    renderWithPageChrome(<TodayPage />);

    await waitFor(() => expect(screen.getByText("Central de pendências")).toBeInTheDocument());
    expect(
      screen.getByText("Não foi possível carregar suas preferências de layout."),
    ).toBeInTheDocument();
    expect(screen.getByText("Painel comercial")).toBeInTheDocument();
  });

  it("quando a busca falha, a tela continua sendo o Meu Dia e diz o que houve", async () => {
    /*
     * Fase 8 do doc 19: antes, a falha devolvia um `EmptyState` solto — sem moldura e sem
     * cabeçalho —, e a rota inteira sumia. O teste conferia o título daquele estado vazio, o
     * que fazia dele um teste da mensagem, não do comportamento.
     *
     * Ordem do dono, 29/09/2026 ("a area de trabalho e uma area nobre"): o `PageHeader` saiu
     * das telas de lista/painel, `TodayPage` incluída — quem identifica a rota agora é a
     * `Topbar` do shell (sempre montada, ao lado de `<Outlet />`, nunca some por causa do
     * estado da página). Esta suíte renderiza `TodayPage` isolada, sem shell por cima, então
     * "o cabeçalho está lá" deixou de ser algo que este teste consegue — ou precisa — provar:
     * a garantia virou estrutural (`AppShellLayout` sempre renderiza `pageTitle`), não mais
     * comportamento de `TodayPage`. O que resta próprio desta tela é a falha anunciada com
     * `role="alert"`, em vez de a página se apagar.
     */
    getTodayOverviewMock.mockReset().mockRejectedValue(new Error("boom"));
    renderWithPageChrome(<TodayPage />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });
});

/**
 * Feedback do dono (F1, doc 12/10): `computeTodayGridSpans` e o unico lugar que decide
 * largura — desligar um bloco em "Personalizar blocos" tem de FECHAR o espaco dele, nunca
 * deixar buraco. As combinacoes abaixo cobrem as 2 linhas que dividem espaco (funil/
 * origem/briefing e metas/agenda); foco, pendencias, painel comercial e equipe nao entram
 * aqui porque sao sempre `lg:col-span-12` sozinhos — "sem equipe" nao muda este calculo,
 * o ultimo caso abaixo prova isso.
 */
describe("computeTodayGridSpans", () => {
  it("tudo ligado: funil e origem dividem com o briefing, metas com a agenda", () => {
    const spans = computeTodayGridSpans({
      comercial: true,
      briefing: true,
      metas: true,
      agenda: true,
    });
    expect(spans).toEqual({
      funnelClassName: "lg:col-span-4",
      originClassName: "lg:col-span-4",
      briefingClassName: "lg:col-span-4",
      metasClassName: "lg:col-span-3",
      agendaClassName: "lg:col-span-3",
    });
  });

  it("sem briefing: funil e origem tomam a linha inteira, 6 e 6", () => {
    const spans = computeTodayGridSpans({
      comercial: true,
      briefing: false,
      metas: true,
      agenda: true,
    });
    expect(spans.funnelClassName).toBe("lg:col-span-6");
    expect(spans.originClassName).toBe("lg:col-span-6");
  });

  it("sem painel comercial: briefing sozinho ocupa a linha inteira", () => {
    const spans = computeTodayGridSpans({
      comercial: false,
      briefing: true,
      metas: true,
      agenda: true,
    });
    expect(spans.briefingClassName).toBe("lg:col-span-12");
  });

  it("sem metas: cada cartao da agenda ocupa span 4, alinhado com a linha de cima", () => {
    const spans = computeTodayGridSpans({
      comercial: true,
      briefing: true,
      metas: false,
      agenda: true,
    });
    expect(spans.agendaClassName).toBe("lg:col-span-4");
  });

  it("sem agenda: metas sozinha ocupa a linha inteira", () => {
    const spans = computeTodayGridSpans({
      comercial: true,
      briefing: true,
      metas: true,
      agenda: false,
    });
    expect(spans.metasClassName).toBe("lg:col-span-12");
  });

  it("sem equipe: equipe nao e parametro da funcao, o calculo nao muda", () => {
    // Equipe (e foco, pendencias e painel comercial em si) nunca dividem linha com outro
    // bloco — ficam de fora da assinatura e usam `lg:col-span-12` fixo em `TodayPage`.
    // Desligar "equipe" em "Personalizar blocos" so some com a ultima linha da grade, sem
    // afetar nenhum span calculado aqui.
    const spans = computeTodayGridSpans({
      comercial: true,
      briefing: true,
      metas: true,
      agenda: true,
    });
    expect(spans).toEqual({
      funnelClassName: "lg:col-span-4",
      originClassName: "lg:col-span-4",
      briefingClassName: "lg:col-span-4",
      metasClassName: "lg:col-span-3",
      agendaClassName: "lg:col-span-3",
    });
  });
});
