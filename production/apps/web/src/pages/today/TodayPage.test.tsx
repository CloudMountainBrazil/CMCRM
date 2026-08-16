import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TodayOverviewDto } from "../../api/today.js";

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

vi.mock("../../api/today.js", () => ({
  getTodayOverview: getTodayOverviewMock,
  getDigestPreferences: vi.fn().mockResolvedValue({
    digestEnabled: false,
    digestChannel: null,
    channelAvailability: { email: true, whatsapp: false },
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
      ambiguousLeads: [{ id: "lead-2", contactName: "Lead sem nome", matches: 2 }],
    },
    commercial: {
      pipelineOwned: {
        value: 1_250_000,
        deltaPct: 12,
        trend: "positivo",
        sparkline: [1, 2, 3],
        currency: "BRL",
        funnel: [{ key: "novo-lead", label: "Novo lead", count: 3, value: 400_000 }],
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
        { id: "e1", title: "Bloqueio agenda", startsAt: "2026-08-15T16:00:00.000Z", endsAt: null },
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

  it("renderiza os 7 blocos com dado real (central de pendências sempre visível + os 6 opcionais)", async () => {
    render(<TodayPage />);

    await waitFor(() => expect(screen.getByText("Meu Dia")).toBeInTheDocument());

    expect(screen.getByText("5 itens esperam por você")).toBeInTheDocument();
    expect(screen.getByText("Desconto de 15% — Empresa Azul")).toBeInTheDocument();
    expect(screen.getByText("Enviar proposta para Empresa Verde")).toBeInTheDocument();

    expect(screen.getByText("Painel comercial")).toBeInTheDocument();
    expect(screen.getByText("R$ 1,25M")).toBeInTheDocument();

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

  it("aprovar um item chama decideApprovalItem e recarrega a visão geral", async () => {
    const user = userEvent.setup();
    render(<TodayPage />);
    await waitFor(() => expect(screen.getByText("Meu Dia")).toBeInTheDocument());

    getTodayOverviewMock.mockResolvedValueOnce(
      buildOverview({ pending: { ...buildOverview().pending, approvals: [] } }),
    );
    await user.click(screen.getAllByRole("button", { name: "Aprovar" })[0]!);

    await waitFor(() =>
      expect(decideApprovalItemMock).toHaveBeenCalledWith("appr-1", "item-1", "aprovado"),
    );
    expect(getTodayOverviewMock).toHaveBeenCalledTimes(2);
  });

  it("desmarcar um bloco na personalização esconde a seção e persiste a preferência", async () => {
    const user = userEvent.setup();
    render(<TodayPage />);
    await waitFor(() => expect(screen.getByText("Meu Dia")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Personalizar blocos" }));
    const checkbox = screen.getByRole("checkbox", { name: "Painel comercial" });
    expect(checkbox).toBeChecked();

    await user.click(checkbox);

    await waitFor(() => expect(saveMyDayPreferencesMock).toHaveBeenCalled());
    expect(saveMyDayPreferencesMock.mock.calls[0]![0]).toContain("painel_comercial");
    await waitFor(() => expect(screen.queryByText("R$ 1,25M")).not.toBeInTheDocument());
  });

  it("mostra fallback de erro (não quebra a página) quando a busca falha", async () => {
    getTodayOverviewMock.mockReset().mockRejectedValue(new Error("boom"));
    render(<TodayPage />);

    await waitFor(() => expect(screen.getByText("Meu Dia indisponível")).toBeInTheDocument());
  });
});
