import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AccountIntelligencePanelDto,
  AccountIntelligenceRunDto,
} from "../../api/account-intelligence.js";
import type { AccountObjectionDto } from "../../api/account-objections.js";
import type { CompanyDetailDto } from "../../api/companies.js";
import { ApiError } from "../../api/client.js";

const {
  getAccountIntelligencePanelMock,
  generateAccountIntelligenceMock,
  askAccountIntelligenceMock,
  getAccountIntelligenceRunMock,
  listAccountObjectionsMock,
  updateAccountObjectionStatusMock,
  createTaskMock,
} = vi.hoisted(() => ({
  getAccountIntelligencePanelMock: vi.fn(),
  generateAccountIntelligenceMock: vi.fn(),
  askAccountIntelligenceMock: vi.fn(),
  getAccountIntelligenceRunMock: vi.fn(),
  listAccountObjectionsMock: vi.fn(),
  updateAccountObjectionStatusMock: vi.fn(),
  createTaskMock: vi.fn(),
}));

vi.mock("../../api/account-intelligence.js", () => ({
  getAccountIntelligencePanel: getAccountIntelligencePanelMock,
  generateAccountIntelligence: generateAccountIntelligenceMock,
  askAccountIntelligence: askAccountIntelligenceMock,
  getAccountIntelligenceRun: getAccountIntelligenceRunMock,
}));

// O custo máximo é pedido ao montar o botão; aqui o CMSaaS o informa.
vi.mock("../../api/ai.js", () => ({
  getCustoDeIa: vi.fn(async () => ({ disponivel: true, mensagem: "Pode custar até US$ 0,01." })),
}));

vi.mock("../../api/account-objections.js", () => ({
  listAccountObjections: listAccountObjectionsMock,
  updateAccountObjectionStatus: updateAccountObjectionStatusMock,
}));

vi.mock("../../api/tasks.js", () => ({
  createTask: createTaskMock,
}));

const { AccountIntelligencePanel } = await import("./AccountIntelligencePanel.js");

const company = { id: "company-1" } as CompanyDetailDto;

function buildFacts(): AccountIntelligencePanelDto["facts"] {
  return {
    health: {
      score: 72,
      severity: "atencao",
      factors: [{ key: "sem-dono", label: "Sem responsável", impact: 10, severity: "atencao" }],
      metrics: {
        openOpportunities: 2,
        openOpportunitiesValue: 100_000,
        openOpportunitiesWithoutNextAction: 0,
        openOpportunitiesOverdueClose: 0,
        openOpportunitiesStale21d: 0,
        wonOpportunities12m: 1,
        lostOpportunities12m: 0,
        contactsTotal: 3,
        contactsWithDecisionRole: 1,
        contactsHostileWithoutPlan: 0,
        daysSinceLastInteraction: 5,
        registrationIrregular: false,
        hasOwner: true,
        openTasks: 1,
        overdueTasks: 0,
        meetings90d: 2,
      },
    },
    risks: [
      {
        key: "sem-proxima-acao",
        label: "Oportunidade sem próxima ação",
        detail: "Oportunidade X está parada há 10 dias.",
        severity: "alto",
        entity: "opportunity",
        entityId: "opp-1",
        entityLabel: "Oportunidade X",
      },
    ],
    digest: { since: "2026-08-01T00:00:00.000Z", isFirstVisit: false, entries: [] },
    whitespace: {
      available: true,
      unavailableReason: null,
      purchased: [{ id: "prod-1", name: "Plano Essencial" }],
      offered: [],
      whitespace: [{ id: "prod-2", name: "Plano Avançado", category: null, adoptedByAccounts: 4 }],
    },
    benchmark: {
      peerCount: 5,
      criteria: "mesmo segmento",
      metrics: [
        {
          key: "ticket-medio",
          label: "Ticket médio",
          accountValue: 1000,
          peerMedian: 1200,
          direction: "maior_melhor",
        },
      ],
    },
    watermarkAt: "2026-08-15T00:00:00.000Z",
  };
}

function buildPanel(
  overrides: Partial<AccountIntelligencePanelDto> = {},
): AccountIntelligencePanelDto {
  return {
    facts: buildFacts(),
    generated: null,
    cache: { isStale: false, staleReason: "nunca_gerado", staleLabel: null, ageHours: null },
    run: null,
    ...overrides,
  };
}

function buildObjection(overrides: Partial<AccountObjectionDto> = {}): AccountObjectionDto {
  return {
    id: "objection-1",
    organizationId: "org-1",
    companyId: "company-1",
    opportunityId: null,
    sourceType: "reuniao",
    sourceMeetingId: null,
    sourceCommunicationId: null,
    text: "Preço acima do orçamento.",
    status: "aberta",
    aiRunId: null,
    createdByUserId: null,
    createdAt: "2026-08-14T12:00:00.000Z",
    updatedAt: "2026-08-14T12:00:00.000Z",
    ...overrides,
  };
}

function buildRun(overrides: Partial<AccountIntelligenceRunDto> = {}): AccountIntelligenceRunDto {
  return {
    id: "run-1",
    status: "concluido",
    output: null,
    evidence: "Evidência real da conta.",
    confidence: "0.8",
    errorMessage: null,
    consolidated: true,
    createdAt: "2026-08-15T12:00:00.000Z",
    finishedAt: "2026-08-15T12:01:00.000Z",
    ...overrides,
  };
}

/**
 * Fase 2.5 (doc 18 §2.5 item 1): baseline de `AccountIntelligencePanel` (cc63) ANTES de
 * decompor em subcomponentes — cobre carregamento dos fatos determinísticos, geração de
 * análise de IA com polling, pergunta livre, objeções reais e criação de tarefa a partir de
 * uma ação sugerida. Roda de novo, sem alterar nenhuma asserção, depois da decomposição.
 */
describe("AccountIntelligencePanel", () => {
  beforeEach(() => {
    getAccountIntelligencePanelMock.mockReset().mockResolvedValue(buildPanel());
    generateAccountIntelligenceMock.mockReset();
    askAccountIntelligenceMock.mockReset();
    getAccountIntelligenceRunMock.mockReset();
    listAccountObjectionsMock.mockReset().mockResolvedValue([buildObjection()]);
    updateAccountObjectionStatusMock.mockReset();
    createTaskMock.mockReset();
  });

  it("carrega os fatos determinísticos e mostra o teaser de IA quando nada foi gerado", async () => {
    render(<AccountIntelligencePanel company={company} />);

    await waitFor(() => expect(screen.getByText("72")).toBeInTheDocument());
    expect(screen.getByText("Análise de IA ainda não gerada")).toBeInTheDocument();
    expect(screen.getByText("O que a análise de IA acrescenta")).toBeInTheDocument();
    expect(screen.getByText("Oportunidade sem próxima ação")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gerar análise" })).toBeInTheDocument();
  });

  it("erro ao carregar diz que falhou sem repetir a mensagem interna do servidor", async () => {
    /*
     * Fase 8 do doc 19: este teste exigia que a frase do backend ("Falha real do servidor.")
     * aparecesse na tela — ou seja, ele PROTEGIA o vazamento. Num carregamento que falha, o
     * que o servidor diz não ajuda quem está olhando e às vezes carrega vocabulário interno;
     * a regra do §5.1.5 ("a tela nunca vê a mensagem interna"), até aqui válida só para o Meu
     * Dia, passa a valer para o produto. O que o teste prova agora é o par: a tela avisa, e
     * avisa com as palavras do produto.
     */
    getAccountIntelligencePanelMock
      .mockReset()
      .mockRejectedValue(new ApiError(500, "Falha real do servidor."));
    render(<AccountIntelligencePanel company={company} />);

    await waitFor(() => expect(screen.getByText("Inteligência indisponível")).toBeInTheDocument());
    expect(screen.getByText(/Não foi possível carregar/)).toBeInTheDocument();
    expect(screen.queryByText("Falha real do servidor.")).not.toBeInTheDocument();
  });

  it("gerar análise dispara a chamada, faz polling e exibe as seções geradas", async () => {
    const user = userEvent.setup();
    generateAccountIntelligenceMock.mockResolvedValue({
      runId: "run-1",
    });
    getAccountIntelligenceRunMock.mockResolvedValue(
      buildRun({
        output: {
          executiveSummary: "Conta saudável, com potencial de expansão.",
        },
      }),
    );
    // `handleGenerate` chama `load()` de novo após disparar a geração e após o polling
    // concluir — as chamadas seguintes ao mount refletem o painel já com a análise em cache
    // (mesmo contrato real do backend: GET depois de gerar volta com `generated` preenchido).
    getAccountIntelligencePanelMock
      .mockReset()
      .mockResolvedValueOnce(buildPanel())
      .mockResolvedValue(
        buildPanel({
          generated: {
            sections: { executiveSummary: "Conta saudável, com potencial de expansão." },
            evidence: "Evidência.",
            confidence: 0.7,
            generatedAt: "2026-08-15T00:00:00.000Z",
            model: "modelo-x",
            costUsd: 0.01,
          },
        }),
      );

    render(<AccountIntelligencePanel company={company} />);
    await waitFor(() => expect(screen.getByText("72")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Gerar análise" }));

    await waitFor(
      () =>
        expect(screen.getByText("Conta saudável, com potencial de expansão.")).toBeInTheDocument(),
      { timeout: 4000 },
    );
    // O texto aparece assim que `load()` roda logo após `generateAccountIntelligence`
    // resolver; `busy` (e o rótulo "Gerando…") só volta a `false` quando o polling de
    // `pollRun` (intervalo real de 2s) detecta a run concluída — por isso este assert tem
    // seu próprio `waitFor`, separado do anterior.
    await waitFor(
      () => expect(screen.getByRole("button", { name: "Atualizar análise" })).toBeInTheDocument(),
      { timeout: 4000 },
    );
  });

  it("perguntar sobre a conta envia a pergunta e mostra a resposta", async () => {
    const user = userEvent.setup();
    askAccountIntelligenceMock.mockResolvedValue({ runId: "run-ask-1" });
    getAccountIntelligenceRunMock.mockResolvedValue(
      buildRun({
        output: { answer: "O último assunto foi o desconto de renovação." },
      }),
    );

    render(<AccountIntelligencePanel company={company} />);
    await waitFor(() => expect(screen.getByText("72")).toBeInTheDocument());

    await user.type(
      screen.getByPlaceholderText("Ex.: qual foi o último assunto tratado com o decisor?"),
      "Qual foi o último assunto tratado?",
    );
    await user.click(screen.getByRole("button", { name: "Perguntar" }));

    await waitFor(
      () =>
        expect(
          screen.getByText("O último assunto foi o desconto de renovação."),
        ).toBeInTheDocument(),
      { timeout: 4000 },
    );
    expect(askAccountIntelligenceMock).toHaveBeenCalledWith(
      "company-1",
      "Qual foi o último assunto tratado?",
    );
  });

  it("objeções reais carregam e marcar como resolvida chama a API com o id certo", async () => {
    const user = userEvent.setup();
    updateAccountObjectionStatusMock.mockResolvedValue(buildObjection({ status: "resolvida" }));

    render(<AccountIntelligencePanel company={company} />);
    await waitFor(() => expect(screen.getByText("Preço acima do orçamento.")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Resolvida" }));

    await waitFor(() =>
      expect(updateAccountObjectionStatusMock).toHaveBeenCalledWith("objection-1", "resolvida"),
    );
    await waitFor(() => expect(screen.getByText("Resolvida")).toBeInTheDocument());
  });

  it("execução de IA abandonada (worker morto) devolve o botão ao estado de disparo e avisa que a execução anterior não terminou", async () => {
    /**
     * Reproduz o achado real de 24/09/2026 (`06-LICOES.md`): worker do Temporal derrubado no
     * meio de `runAiAgentActivity` deixa `ai_runs.status` em `em_execucao` para sempre. O
     * backend (`AccountIntelligenceService.projectRunStatus`) projeta isso como `"abandonada"`
     * depois da janela de `ABANDONED_JOB_WINDOW_MS` — este teste prova o lado da tela: o botão
     * não pode continuar em "Gerando…" (desabilitado) para uma execução que nunca vai terminar,
     * e a pessoa usuária precisa de um motivo, não só o botão voltando sozinho.
     */
    getAccountIntelligencePanelMock.mockReset().mockResolvedValue(
      buildPanel({
        run: {
          id: "run-abandonado",
          status: "abandonada",
          errorMessage: null,
          createdAt: "2026-09-24T18:33:31.000Z",
        },
      }),
    );

    render(<AccountIntelligencePanel company={company} />);
    await waitFor(() => expect(screen.getByText("72")).toBeInTheDocument());

    const button = screen.getByRole("button", { name: "Gerar análise" });
    expect(button).not.toBeDisabled();
    expect(
      screen.getByText(
        "A geração anterior desta análise não terminou. Clique em Gerar para tentar de novo.",
      ),
    ).toBeInTheDocument();
    // Nenhum poll deve ter sido iniciado para uma execução que o backend já marcou como morta.
    expect(getAccountIntelligenceRunMock).not.toHaveBeenCalled();
  });

  it("criar tarefa a partir de uma próxima melhor ação chama createTask e mostra o aviso", async () => {
    const user = userEvent.setup();
    getAccountIntelligencePanelMock.mockReset().mockResolvedValue(
      buildPanel({
        generated: {
          sections: {
            executiveSummary: "Resumo.",
            nextBestActions: [
              {
                title: "Agendar reunião de expansão",
                why: "Conta com potencial de upsell.",
                actionType: "criar_tarefa",
                suggestedDueInDays: 3,
              },
            ],
          },
          evidence: "Evidência.",
          confidence: 0.7,
          generatedAt: "2026-08-15T00:00:00.000Z",
          model: "modelo-x",
          costUsd: 0.01,
        },
      }),
    );
    createTaskMock.mockResolvedValue({});

    render(<AccountIntelligencePanel company={company} />);
    await waitFor(() =>
      expect(screen.getByText("Agendar reunião de expansão")).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Criar tarefa (3d)" }));

    await waitFor(() => expect(createTaskMock).toHaveBeenCalledTimes(1));
    const [payload] = createTaskMock.mock.calls[0]!;
    expect(payload.companyId).toBe("company-1");
    expect(payload.title).toBe("Agendar reunião de expansão");
    expect(payload.origin).toBe("ia");
    await waitFor(() =>
      expect(screen.getByText("Tarefa criada: Agendar reunião de expansão")).toBeInTheDocument(),
    );
  });

  /**
   * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — o sentinela "sem base" do agente
   * (`inteligencia-conta`: os quatro campos numéricos de `sowEstimate` zerados ao mesmo
   * tempo) nunca pode renderizar como "0%"/barra zerada — vira o rótulo "sem estimativa".
   */
  it('SOW com sentinela "sem base" (quatro campos zerados) mostra "sem estimativa", nunca 0%', async () => {
    getAccountIntelligencePanelMock.mockReset().mockResolvedValue(
      buildPanel({
        generated: {
          sections: {
            executiveSummary: "Conta nova, sem histórico de compras.",
            sowEstimate: {
              percent: 0,
              potentialAnnual: 0,
              currentAnnual: 0,
              gap: 0,
              rationale: "sem histórico de compras suficiente para estimar",
            },
          },
          evidence: "Evidência.",
          confidence: 0.3,
          generatedAt: "2026-08-15T00:00:00.000Z",
          model: "modelo-x",
          costUsd: 0.01,
        },
      }),
    );

    render(<AccountIntelligencePanel company={company} />);

    await waitFor(() =>
      expect(
        screen.getByText("Sem estimativa (sem base suficiente para calcular)."),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
  });
});
