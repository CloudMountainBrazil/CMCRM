import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * CRM-AUD (d)/(e): a tela de Relatórios só oferece a escrita que o servidor aceita —
 * `business.write` (ação ao vendedor, ação em lote, meta pessoal) e `sales_targets.write` (meta
 * de liderança). Visualizador (só `reports.view`) não vê botão de escrita; Gestor (sem
 * `sales_targets.write`) não vê o diálogo de meta de liderança.
 */
let mockTab = "pipeline-risco";
const sessao: { user: unknown } = { user: null };
const metasExtras: unknown[] = [];
let semMetaDeLideranca = false;

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useSearch: ({ select }: { select?: (s: { tab?: string }) => unknown } = {}) =>
      select ? select({ tab: mockTab }) : { tab: mockTab },
  };
});
vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useUsuarioDaSessao: () => ({ user: sessao.user, loading: false, erro: null }),
  };
});
vi.mock("../../shell/PageChromeContext.js", () => ({ usePageChrome: () => undefined }));
vi.mock("./ManualReportsPanel.js", () => ({ ManualReportsPanel: () => null }));
vi.mock("./ValueAccuracyTab.js", () => ({ ValueAccuracyTab: () => null }));
vi.mock("../../api/tasks.js", () => ({ createTask: vi.fn() }));
vi.mock("../../api/sales-targets.js", () => ({
  deleteSalesTarget: vi.fn(),
  createSalesTarget: vi.fn(),
}));
vi.mock("../../api/users-teams.js", () => ({
  listTeams: () => Promise.resolve([]),
  listUsers: () => Promise.resolve([]),
}));

const forecastLider = {
  id: "t1",
  targetType: "organizacao",
  targetName: "Organização",
  label: null,
  metricKey: "receita_ganha",
  metricLabel: "Receita ganha",
  metricGroup: "resultado",
  unit: "BRL",
  direction: "maior_melhor",
  source: "lider",
  parentTargetId: null,
  periodStart: "2026-12-01T00:00:00Z",
  periodEnd: "2026-12-31T00:00:00Z",
  targetValue: 1000,
  currency: "BRL",
  actualValue: 100,
  attainmentRatio: 0.1,
  status: "em_risco",
  isSnapshot: false,
  sourceNote: null,
  childrenCount: 0,
  allocatedToChildren: null,
  unallocated: null,
  overAllocated: false,
  additive: true,
};

vi.mock("../../api/analytics.js", () => ({
  getPipelineOverview: () =>
    Promise.resolve({
      openPipelineValue: 0,
      wonValue: 0,
      riskyOpportunitiesCount: 0,
      overdueTasksCount: 0,
      companiesCount: 0,
      openOpportunitiesCount: 0,
      funnel: [],
      distributionByStage: [],
      distributionByOrigin: [],
      distributionBySeller: [],
      distributionByTeam: [],
    }),
  getPipelineRisk: () =>
    Promise.resolve({
      items: [
        {
          id: "o1",
          name: "Negócio X",
          value: 10,
          companyId: "c1",
          companyName: "Acme",
          stageName: "Proposta",
          ownerUserId: "u9",
          ownerName: "Ana",
          expectedCloseDate: null,
          daysInStage: 3,
          severity: "alto",
          score: 5,
          factors: [],
          riskLevel: "alto",
          reasons: [],
        },
      ],
      totalValueAtRisk: 10,
      valueAtRiskBySeverity: {},
      countsBySeverity: {},
      historyAvailable: true,
    }),
  getDataQuality: () =>
    Promise.resolve({
      groups: [
        {
          kind: "oportunidade_sem_responsavel",
          label: "Oportunidade sem responsável",
          description: "d2",
          severity: "alto",
          bulkAction: "atribuir_responsavel",
          entity: "opportunity",
          count: 1,
          financialImpact: 0,
          items: [
            {
              kind: "oportunidade_sem_responsavel",
              entityId: "o2",
              entityLabel: "Negócio órfão",
              contextLabel: null,
              ownerUserId: null,
              ownerName: null,
              severity: "alto",
              financialImpact: null,
            },
          ],
        },
        {
          kind: "sem_proxima_acao",
          label: "Sem próxima ação",
          description: "d",
          severity: "alto",
          bulkAction: "criar_tarefa",
          entity: "opportunity",
          count: 1,
          financialImpact: 0,
          items: [
            {
              kind: "sem_proxima_acao",
              entityId: "o1",
              entityLabel: "Negócio X",
              contextLabel: null,
              ownerUserId: null,
              ownerName: null,
              severity: "alto",
              financialImpact: null,
            },
          ],
        },
      ],
      totalIssues: 1,
      totalFinancialImpact: 0,
      distinctOpportunityImpact: 0,
      countsBySeverity: {},
      opportunitiesWithoutNextAction: [],
      peopleWithoutPhone: [],
      ambiguousLeads: [],
      companiesWithoutGroup: [],
    }),
  getClosingMetrics: () =>
    Promise.resolve({
      wonCount: 0,
      lostCount: 0,
      winRate: null,
      avgCycleDaysWon: null,
      avgCycleDaysLost: null,
      winRateBySeller: [],
      winRateByOrigin: [],
      lossReasons: [],
    }),
  getForecast: () =>
    Promise.resolve([...(semMetaDeLideranca ? [] : [forecastLider]), ...metasExtras]),
  getSellerActivity: () => Promise.resolve([]),
  getLeadOriginPerformance: () => Promise.resolve([]),
  getHealthTrend: () => Promise.resolve({ available: false, points: [], note: null }),
  getMetricCatalog: () => Promise.resolve([]),
  runBulkAction: vi.fn(),
}));

const { ReportsPage } = await import("./ReportsPage.js");
const { createTask } = await import("../../api/tasks.js");

const metaPessoal = (id: string, rotulo: string, dono: string) => ({
  ...forecastLider,
  id,
  label: rotulo,
  source: "pessoal",
  targetType: "vendedor",
  targetName: rotulo,
  ownerUserId: dono,
});

function perfil(capabilities: string[], role: "org_admin" | "member" = "member") {
  return { id: "u1", name: "U", email: "u@x", role, phone: null, jobTitle: null, capabilities };
}

beforeEach(() => {
  semMetaDeLideranca = false;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("ReportsPage — escrita só com a permissão que o servidor exige (CRM-AUD)", () => {
  it("(d) Visualizador: sem 'Criar ação ao vendedor'", async () => {
    mockTab = "pipeline-risco";
    sessao.user = perfil(["reports.view"]);
    render(<ReportsPage />);
    await screen.findByText("Negócio X");
    expect(screen.queryByRole("button", { name: "Criar ação ao vendedor" })).toBeNull();
  });

  it("Executivo (business.write) vê 'Criar ação ao vendedor'", async () => {
    mockTab = "pipeline-risco";
    sessao.user = perfil(["reports.view", "business.write"]);
    render(<ReportsPage />);
    expect(await screen.findByRole("button", { name: "Criar ação ao vendedor" })).toBeTruthy();
  });

  it("(d) Visualizador: sem ação em lote nem caixas de seleção na Qualidade dos dados", async () => {
    mockTab = "qualidade-dados";
    sessao.user = perfil(["reports.view"]);
    render(<ReportsPage />);
    await screen.findByText(/Sem próxima ação/);
    expect(screen.queryByText(/Criar tarefa para os selecionados/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("(d) Visualizador: sem '+ Meta' e sem 'Remover' em Metas e forecast", async () => {
    mockTab = "metas-forecast";
    sessao.user = perfil(["reports.view"]);
    render(<ReportsPage />);
    await screen.findByText("Receita ganha");
    expect(screen.queryByRole("button", { name: "+ Meta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remover" })).toBeNull();
  });

  it("CRM-L3b (b): Visualizador com meta própria a VÊ na tela, só leitura e com o título de metas do próprio usuário", async () => {
    mockTab = "metas-forecast";
    sessao.user = { ...perfil(["reports.view"]), profileSlug: "visualizador" };
    render(<ReportsPage />);
    await screen.findByText("Receita ganha");
    expect(screen.getByText("Metas atribuídas a você")).toBeTruthy();
    expect(screen.queryByText(/Nenhuma meta/)).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Meta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remover" })).toBeNull();
  });

  it("CRM-L3b (b): Visualizador sem meta própria lê um vazio que fala DELE, não 'da organização'", async () => {
    mockTab = "metas-forecast";
    semMetaDeLideranca = true;
    sessao.user = { ...perfil(["reports.view"]), profileSlug: "visualizador" };
    render(<ReportsPage />);
    await screen.findByText("Você não tem meta cadastrada");
    expect(screen.getByText(/a liderança cadastrar uma meta para você/)).toBeTruthy();
    expect(screen.queryByText(/da organização/)).toBeNull();
  });

  it("CRM-L3b: Diretor sem metas segue lendo o vazio da organização", async () => {
    mockTab = "metas-forecast";
    semMetaDeLideranca = true;
    sessao.user = { ...perfil(["reports.view"]), profileSlug: "diretor-comercial" };
    render(<ReportsPage />);
    expect(await screen.findByText("Nenhuma meta da organização cadastrada")).toBeTruthy();
  });

  it("(e) Gestor (business.write, sem sales_targets.write): sem 'Remover' da meta de liderança e o diálogo é o de meta PESSOAL", async () => {
    mockTab = "metas-forecast";
    sessao.user = perfil(["reports.view", "business.write"]);
    render(<ReportsPage />);
    await screen.findByText("Receita ganha");
    expect(screen.queryByRole("button", { name: "Remover" })).toBeNull();
    const gatilho = await screen.findByRole("button", { name: "+ Meta" });
    gatilho.click();
    await waitFor(() => expect(screen.getByText("Nova meta pessoal")).toBeTruthy());
    expect(screen.queryByText("Nova meta", { exact: true })).toBeNull();
  });

  it("Executivo (sales_targets.write) vê 'Nova meta' de liderança e 'Remover'", async () => {
    mockTab = "metas-forecast";
    sessao.user = perfil(["reports.view", "business.write", "sales_targets.write"]);
    render(<ReportsPage />);
    await screen.findByText("Receita ganha");
    expect(await screen.findByRole("button", { name: "Remover" })).toBeTruthy();
    (await screen.findByRole("button", { name: "+ Meta" })).click();
    await waitFor(() => expect(screen.getByText("Nova meta", { exact: true })).toBeTruthy());
  });

  it("(c) Gestor: sem 'Remover' em meta pessoal ALHEIA; com 'Remover' na PRÓPRIA (CRM-AUD2)", async () => {
    mockTab = "metas-forecast";
    metasExtras.length = 0;
    metasExtras.push(
      metaPessoal("p-alheia", "Meta da Ana", "u9"),
      metaPessoal("p-propria", "Minha meta", "u1"),
    );
    sessao.user = perfil(["reports.view", "business.write"]);
    render(<ReportsPage />);
    await screen.findByText("Meta da Ana");
    await screen.findByText("Minha meta");
    // Só a pessoal própria tem "Remover": a de liderança (sem sales_targets.write) e a alheia, não.
    const botoes = screen.getAllByRole("button", { name: "Remover" });
    expect(botoes).toHaveLength(1);
    const linhaPropria = screen.getByText("Minha meta").closest("tr");
    expect(linhaPropria?.contains(botoes[0] ?? null)).toBe(true);
    metasExtras.length = 0;
  });

  /**
   * CRM-L3 (item 2, dono): "Atribuir responsável" só para perfil comercial — o mesmo recorte do
   * servidor (`assertViewerPodeAtribuir`). Criar tarefa em lote segue `business.write`.
   */
  describe("CRM-L3: Atribuir responsável só para perfil comercial", () => {
    const BOTAO = /Atribuir responsável aos selecionados/;
    const comPerfil = (slug: string, capabilities: string[]) => ({
      ...perfil(capabilities),
      profileSlug: slug,
    });

    it.each([
      ["Gestor", comPerfil("gestor-comercial", ["reports.view", "business.write"])],
      ["Executivo", comPerfil("executivo-comercial", ["reports.view", "business.write"])],
      ["Administrador", { ...perfil([], "org_admin"), profileSlug: null }],
    ])("%s vê o botão", async (_nome, user) => {
      mockTab = "qualidade-dados";
      sessao.user = user;
      render(<ReportsPage />);
      await screen.findByText(/Oportunidade sem responsável/);
      expect(screen.getByRole("button", { name: BOTAO })).toBeTruthy();
    });

    it.each([
      ["Diretor", comPerfil("diretor-comercial", ["reports.view", "business.write"])],
      ["Pré-vendas", comPerfil("pre-vendas", ["reports.view", "business.write"])],
      ["Visualizador", comPerfil("visualizador", ["reports.view"])],
    ])("%s não vê o botão; criar tarefa em lote segue por business.write", async (nome, user) => {
      mockTab = "qualidade-dados";
      sessao.user = user;
      render(<ReportsPage />);
      await screen.findByText(/Oportunidade sem responsável/);
      expect(screen.queryByRole("button", { name: BOTAO })).toBeNull();
      const tarefa = screen.queryByRole("button", { name: /Criar tarefa para os selecionados/ });
      if (nome === "Visualizador") expect(tarefa).toBeNull();
      else expect(tarefa).toBeTruthy();
    });
  });

  /** CRM-L5 (item 1): confirmação antes de criar; o mesmo pedido repetido não cria duas ações. */
  it("CRM-L5: Criar ação ao vendedor abre o diálogo, não cria nada ao clicar, e a confirmação repetida cria UMA ação com a mesma chave", async () => {
    mockTab = "pipeline-risco";
    sessao.user = perfil(["reports.view", "business.write"]);
    let concluir: ((v: unknown) => void) | undefined;
    vi.mocked(createTask).mockReset();
    vi.mocked(createTask).mockImplementation(
      () => new Promise((resolve) => (concluir = resolve)) as never,
    );
    render(<ReportsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Criar ação ao vendedor" }));

    expect(await screen.findByText("Nova ação para o vendedor")).toBeTruthy();
    expect(createTask).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("O que o vendedor vai receber"), {
      target: { value: "Ligar hoje e confirmar a proposta" },
    });
    const confirmar = screen.getByRole("button", { name: "Criar ação" });
    fireEvent.click(confirmar);
    fireEvent.click(confirmar);
    fireEvent.submit(confirmar.closest("form")!);

    expect(createTask).toHaveBeenCalledTimes(1);
    const corpo = vi.mocked(createTask).mock.calls[0]![0];
    expect(corpo).toMatchObject({
      opportunityId: "o1",
      assigneeUserId: "u9",
      description: "Ligar hoje e confirmar a proposta",
    });
    expect(corpo.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
    concluir?.({});
    expect(await screen.findByText("Tarefa criada")).toBeTruthy();
  });
});
