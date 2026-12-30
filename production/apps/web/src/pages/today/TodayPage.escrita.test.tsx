import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { TodayOverviewDto } from "../../api/today.js";
import { renderWithPageChrome } from "../../shell/renderWithPageChrome.js";

/** CRM-AUD (d): o Meu Dia não oferece ao Visualizador o que `business.write` guarda no servidor. */
const sessao: { user: unknown } = { user: null };
const { getTodayOverviewMock } = vi.hoisted(() => ({ getTodayOverviewMock: vi.fn() }));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => vi.fn() };
});
vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useUsuarioDaSessao: () => ({ user: sessao.user, loading: false, erro: null }),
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
  saveMyDayPreferences: vi.fn(),
  generateDailyBriefing: vi.fn(),
}));
vi.mock("../../api/approvals.js", () => ({ decideApprovalItem: vi.fn() }));
vi.mock("../../api/sales-targets.js", () => ({ createSalesTarget: vi.fn() }));

const { TodayPage } = await import("./TodayPage.js");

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

function perfil(capabilities: string[]) {
  return {
    id: "u1",
    name: "U",
    email: "u@x",
    role: "member",
    phone: null,
    jobTitle: null,
    capabilities,
  };
}

beforeEach(() => {
  getTodayOverviewMock.mockReset().mockResolvedValue(
    buildOverview({
      briefing: {
        lines: [],
        status: "sem_briefing",
        generatedAt: null,
        runId: null,
        errorMessage: null,
      },
      personalTargets: [],
    }),
  );
});

describe("TodayPage — escrita só com business.write (CRM-AUD)", () => {
  it("(d) Visualizador: sem 'Gerar briefing' nem 'Criar meta'", async () => {
    sessao.user = perfil(["reports.view"]);
    renderWithPageChrome(<TodayPage />);
    await screen.findByText("Nenhum briefing gerado hoje");
    expect(screen.queryByRole("button", { name: "Gerar briefing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Criar meta" })).toBeNull();
  });

  it("Executivo: vê 'Gerar briefing' e 'Criar meta'", async () => {
    sessao.user = perfil(["reports.view", "business.write"]);
    renderWithPageChrome(<TodayPage />);
    await screen.findByText("Nenhum briefing gerado hoje");
    expect(screen.getByRole("button", { name: "Gerar briefing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Criar meta" })).toBeTruthy();
  });
});
