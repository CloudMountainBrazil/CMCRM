import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  HISTORICO_RESTRITO_DESCRICAO,
  HISTORICO_RESTRITO_TITULO,
} from "../../shared/historicoDeAuditoria.js";
import { DICA_SOMENTE_LEITURA, definirModoDeBloqueio } from "../../shared/licenca.js";
import type { AuditLogEntryDto } from "../../api/audit.js";
import type { CommunicationDto } from "../../api/communications.js";
import type { MeetingDto } from "../../api/meetings.js";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import type { PipelineDto, PipelineStageDto } from "../../api/pipelines.js";

const navigateMock = vi.fn();
/** Simula o `?tab=` da URL — ver `useSearch` abaixo. `undefined` é "sem parâmetro nenhum". */
let mockSearchTab: string | undefined;
/** CMPCP item 3: simula o `?ganhar=1` do aviso de aceite do cliente. */
let mockSearchGanhar: boolean | undefined;
/** "Definir ação" do Meu Dia (`?acao=1`). */
let mockSearchAcao: boolean | undefined;

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useNavigate: () => navigateMock,
    useParams: () => ({ opportunityId: "opp-1" }),
    useSearch: ({
      select,
    }: {
      select?: (search: { tab?: string; ganhar?: boolean; acao?: boolean }) => unknown;
    } = {}) => {
      const search = { tab: mockSearchTab, ganhar: mockSearchGanhar, acao: mockSearchAcao };
      return select ? select(search) : search;
    },
  };
});

vi.mock("../activities/ActivityTimeline.js", () => ({
  ActivityTimeline: () => <div data-testid="activity-timeline-stub" />,
}));
vi.mock("../proposals/ProposalsPanel.js", () => ({
  ProposalsPanel: ({ refreshKey }: { refreshKey?: number }) => (
    <div data-testid="proposals-panel-stub" data-refresh={refreshKey} />
  ),
}));
vi.mock("../documents/DocumentsPanel.js", () => ({
  DocumentsPanel: ({ refreshKey }: { refreshKey?: number }) => (
    <div data-testid="documents-panel-stub" data-refresh={refreshKey} />
  ),
}));
vi.mock("./EnrichmentSuggestionsPanel.js", () => ({
  EnrichmentSuggestionsPanel: () => <div data-testid="enriquecimento-stub" />,
}));
/** CRM-ENT: o canal ao vivo é dublado — o teste dispara "conectou" e "chegou algo" à mão. */
const ao = vi.hoisted(() => ({
  conectar: undefined as (() => void) | undefined,
  evento: undefined as (() => void) | undefined,
}));
vi.mock("./usePresalesLiveUpdates.js", () => ({
  usePresalesLiveUpdates: (
    _id: string | undefined,
    onConectar: () => void,
    onEvento: () => void,
  ) => {
    ao.conectar = onConectar;
    ao.evento = onEvento;
  },
}));
/*
 * F4 do doc 16: a trilha de valor mora na Visão geral, que é a aba que abre por padrão — então ela
 * monta em TODO teste deste arquivo. Aqui se dubla a API, e não o componente (como se faz com os
 * painéis das outras abas): assim o painel de verdade renderiza, e qualquer erro dentro dele
 * derruba estes testes em vez de aparecer só em produção. Foi exatamente assim que a ausência
 * deste mock apareceu: a página inteira vinha vazia.
 */
vi.mock("../../api/value-trail.js", () => ({
  listValueTrail: vi.fn().mockResolvedValue([
    {
      id: "vt-1",
      previousValue: 100000,
      newValue: 125000,
      currency: "BRL",
      source: "proposal",
      stageName: "Negociação",
      changedByName: "Ana (CMPCP)",
      proposalId: "p-1",
      demandId: "d-1",
      note: "proposta prop_1 v2 (sent)",
      occurredAt: "2026-08-27T12:00:00.000Z",
    },
  ]),
  getValueTrailKpi: vi.fn(),
}));

const {
  getOpportunityMock,
  moveOpportunityStageMock,
  rerouteOpportunityMock,
  updateOpportunityMock,
  listPipelinesMock,
  listMeetingsMock,
  listCommunicationsMock,
  listAuditLogMock,
  listOpportunityReopeningsMock,
  listOpportunityTimelineMock,
} = vi.hoisted(() => ({
  getOpportunityMock: vi.fn(),
  moveOpportunityStageMock: vi.fn(),
  rerouteOpportunityMock: vi.fn(),
  updateOpportunityMock: vi.fn(),
  listPipelinesMock: vi.fn(),
  listMeetingsMock: vi.fn(),
  listCommunicationsMock: vi.fn(),
  listAuditLogMock: vi.fn(),
  listOpportunityReopeningsMock: vi.fn(),
  listOpportunityTimelineMock: vi.fn(),
}));

vi.mock("../../api/opportunities.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/opportunities.js")>();
  return {
    ...actual,
    getOpportunity: getOpportunityMock,
    moveOpportunityStage: moveOpportunityStageMock,
    rerouteOpportunity: rerouteOpportunityMock,
    updateOpportunity: updateOpportunityMock,
    listOpportunityReopenings: listOpportunityReopeningsMock,
    listOpportunityTimeline: listOpportunityTimelineMock,
  };
});

vi.mock("../../api/loss-reasons.js", () => ({ listLossReasons: () => Promise.resolve([]) }));
vi.mock("../../api/pipelines.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/pipelines.js")>();
  return { ...actual, listPipelines: listPipelinesMock };
});

vi.mock("../../api/meetings.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/meetings.js")>();
  return {
    ...actual,
    listMeetings: listMeetingsMock,
    getMeeting: vi.fn(),
    uploadOpportunityVoiceNote: vi.fn(),
  };
});

vi.mock("../../api/communications.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/communications.js")>();
  return { ...actual, listCommunications: listCommunicationsMock };
});

vi.mock("../../api/audit.js", () => ({
  listAuditLog: listAuditLogMock,
}));

/** CRM-AUD: a trilha de auditoria depende do papel da sessão; o padrão dos testes é o Administrador. */
const sessao: { role: "org_admin" | "member"; interruptor: boolean } = {
  role: "org_admin",
  interruptor: true,
};
const cmpcp = { integrado: true, demandas: 0 };
vi.mock("../../api/presales.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/presales.js")>()),
  getPresalesStatus: () => Promise.resolve({ integrado: cmpcp.integrado }),
  listPresalesDemands: () =>
    Promise.resolve(Array.from({ length: cmpcp.demandas }, (_, i) => ({ id: `d-${i}` }))),
}));
vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useShellData: () => ({
      user: { role: sessao.role, capabilities: [] },
      presalesConfigured: sessao.interruptor,
    }),
  };
});

const { todayDateInputValue } = await import("./format.js");
const { OpportunityDetailPage } = await import("./OpportunityDetailPage.js");
const { guardarPrevia } = await import("./previa.js");

function buildOpportunity(overrides: Partial<OpportunityListItemDto> = {}): OpportunityListItemDto {
  return {
    id: "opp-1",
    name: "Expansão Empresa Azul",
    companyId: "company-1",
    companyName: "Empresa Azul",
    pipelineId: "pipeline-1",
    stageId: "stage-1",
    stageKey: "qualificacao",
    stageName: "Qualificação",
    stageType: "aberta",
    dealType: "nova_venda",
    ownerUserId: "user-1",
    ownerName: "Ana Vendas",
    presalesUserId: null,
    presalesUserName: null,
    origin: "Indicação",
    status: "aberta",
    value: "50000",
    currency: "BRL",
    expectedCloseDate: "2026-09-01",
    probability: 60,
    nextAction: "Enviar proposta",
    nextActionDate: "2026-08-20",
    outcomeReason: null,
    latestProposalSummary: null,
    risks: [],
    lastContactAt: "2026-08-14T12:00:00.000Z",
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-14T12:00:00.000Z",
    customFields: {},
    ...overrides,
  };
}

function buildStage(overrides: Partial<PipelineStageDto> = {}): PipelineStageDto {
  return {
    id: "stage-2",
    pipelineId: "pipeline-1",
    key: "proposta",
    name: "Proposta",
    order: 2,
    type: "aberta",
    tone: null,
    description: null,
    entryCriteria: null,
    exitTrigger: null,
    suggestedProbability: null,
    requiresNextAction: false,
    requiresExpectedCloseDate: false,
    isActive: true,
    ...overrides,
  };
}

function buildPipeline(overrides: Partial<PipelineDto> = {}): PipelineDto {
  return {
    id: "pipeline-1",
    name: "Pipeline padrão",
    isDefault: true,
    dealType: "nova_venda",
    createdAt: "2026-01-01T00:00:00.000Z",
    stages: [
      { ...buildStage({ id: "stage-1", key: "qualificacao", name: "Qualificação", order: 1 }) },
      buildStage(),
    ],
    ...overrides,
  };
}

function buildCommunication(overrides: Partial<CommunicationDto> = {}): CommunicationDto {
  return {
    id: "comm-1",
    channel: "whatsapp",
    contactPhone: "+5511999999999",
    contactEmail: "",
    contactName: "Carlos Comprador",
    subject: null,
    messageCount: 1,
    hasAttachments: false,
    status: "aguardando_humano",
    companyId: "company-1",
    companyName: "Empresa Azul",
    opportunityId: "opp-1",
    opportunityName: "Expansão Empresa Azul",
    personId: null,
    personName: null,
    assigneeUserId: null,
    assigneeUserName: null,
    createdByUserId: null,
    lastMessageAt: "2026-08-15T12:00:00.000Z",
    lastMessagePreview: "Podemos fechar essa semana?",
    lastMessageDirection: "inbound",
    createdAt: "2026-08-14T12:00:00.000Z",
    updatedAt: "2026-08-15T12:00:00.000Z",
    ...overrides,
  };
}

function buildMeeting(overrides: Partial<MeetingDto> = {}): MeetingDto {
  return {
    id: "meeting-1",
    title: "Reunião de descoberta",
    kind: "externa",
    scheduledAt: "2026-08-10T15:00:00.000Z",
    attendeeNames: ["Ana Vendas", "Carlos Comprador"],
    status: "processada",
    companyId: "company-1",
    companyName: "Empresa Azul",
    opportunityId: "opp-1",
    opportunityName: "Expansão Empresa Azul",
    recordingStorageKey: null,
    transcriptText: null,
    transcriptProvider: null,
    briefingSummary: null,
    briefingActionItems: null,
    processingError: null,
    createdByUserId: null,
    createdByUserName: null,
    createdAt: "2026-08-10T15:00:00.000Z",
    updatedAt: "2026-08-10T15:00:00.000Z",
    ...overrides,
  };
}

function buildAuditEntry(overrides: Partial<AuditLogEntryDto> = {}): AuditLogEntryDto {
  return {
    id: "audit-1",
    actorUserId: "user-1",
    actorUserName: "Ana Vendas",
    action: "update",
    entityTable: "opportunities",
    entityId: "opp-1",
    changes: { old: { stageName: "Prospecção" }, new: { stageName: "Qualificação" } },
    createdAt: "2026-08-14T12:00:00.000Z",
    ...overrides,
  };
}

/**
 * Fase 2.5 (doc 18 §2.5 item 1): baseline de `OpportunityDetailPage` (cc46) ANTES de
 * decompor em subcomponentes — cobre cabeçalho/reroteamento, avanço de etapa (com e sem
 * dados obrigatórios faltando), aba Comunicações, aba Reuniões e aba Histórico. Roda de
 * novo, sem alterar nenhuma asserção, depois da decomposição. `ActivityTimeline`,
 * `ProposalsPanel` e `DocumentsPanel` são mockados como stubs — não fazem parte desta
 * decomposição, só são montados porque o `Tabs` do design-system monta todo o conteúdo das
 * abas de uma vez.
 */
describe("OpportunityDetailPage", () => {
  beforeEach(() => {
    navigateMock.mockReset();
    sessao.role = "org_admin";
    definirModoDeBloqueio(null);
    mockSearchTab = undefined;
    mockSearchGanhar = undefined;
    getOpportunityMock.mockReset().mockResolvedValue(buildOpportunity());
    listOpportunityReopeningsMock.mockReset().mockResolvedValue([]);
    listOpportunityTimelineMock.mockReset().mockResolvedValue({ items: [] });
    listPipelinesMock.mockReset().mockResolvedValue([buildPipeline()]);
    listMeetingsMock.mockReset().mockResolvedValue([buildMeeting()]);
    listCommunicationsMock.mockReset().mockResolvedValue([buildCommunication()]);
    listAuditLogMock
      .mockReset()
      .mockResolvedValue({ items: [buildAuditEntry()], page: 1, pageSize: 20, total: 1 });
    moveOpportunityStageMock.mockReset();
    rerouteOpportunityMock.mockReset();
    updateOpportunityMock.mockReset();
  });

  /*
   * U-NOVO-TESTE-CABECALHO-OPORTUNIDADE (QA F3, 09/11): este teste ficou parado em
   * 'R$ 50mil' (sem espaço). O commit ec876e57 (U-CRMB-03, QA F2, CMCRM-034) mudou
   * formatCurrencyBRL de propósito para 'R$ 50 mil' (com espaço antes de 'mil') — a tela
   * está certa, o teste é que não acompanhou a mudança.
   */
  it("carrega e mostra o cabeçalho com nome, empresa e resumo comercial", async () => {
    render(<OpportunityDetailPage />);

    await waitFor(() =>
      expect(screen.getByText("Expansão Empresa Azul · Empresa Azul")).toBeInTheDocument(),
    );
    expect(screen.getByText(/Qualificação · R\$ 50 mil · Fechamento/)).toBeInTheDocument();
  });

  it("vindo do cartão, mostra nome e responsável antes de a carga terminar", () => {
    getOpportunityMock.mockReset().mockReturnValue(new Promise(() => undefined));
    guardarPrevia(buildOpportunity());
    render(<OpportunityDetailPage />);

    expect(screen.getByText("Expansão Empresa Azul")).toBeInTheDocument();
    expect(screen.getByText(/Responsável: /)).toBeInTheDocument();
  });

  it("oportunidade não encontrada mostra estado vazio com botão de voltar", async () => {
    getOpportunityMock.mockReset().mockRejectedValue(new Error("404"));
    render(<OpportunityDetailPage />);

    await waitFor(() =>
      expect(screen.getByText("Oportunidade não encontrada")).toBeInTheDocument(),
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Voltar para Oportunidades" }));
    expect(navigateMock).toHaveBeenCalledWith({ to: "/app/opportunities" });
  });

  /*
   * Decisão do dono em 11/10: `pages/proposals/ProposalsPage.tsx` abre a oportunidade com
   * `search: { tab: "propostas" }` ao clicar numa linha. Antes desta correção o link existia
   * e não funcionava — caía sempre na primeira aba.
   */
  it("?tab=propostas na URL abre a aba Propostas (link vindo de ProposalsPage)", async () => {
    mockSearchTab = "propostas";
    render(<OpportunityDetailPage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Propostas" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
  });

  it("CRM-ENT: ?tab=enriquecimento abre a aba Enriquecimento", async () => {
    mockSearchTab = "enriquecimento";
    render(<OpportunityDetailPage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Enriquecimento" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
  });

  it("CRM-ENT: a entrega da proposta atualiza a Visão geral (resumo e trilha) ao vivo", async () => {
    render(<OpportunityDetailPage />);
    await screen.findByText("Situação atual");
    // a primeira conexão não recarrega nada: a página acabou de carregar
    const chamadasIniciais = getOpportunityMock.mock.calls.length;
    act(() => ao.conectar?.());
    expect(getOpportunityMock.mock.calls).toHaveLength(chamadasIniciais);

    getOpportunityMock.mockResolvedValue(
      buildOpportunity({
        latestProposalSummary: "Proposta v1 • Entregue pelo CMPCP • R$ 1.234,56",
      }),
    );
    act(() => ao.evento?.());
    expect(
      await screen.findByText("Proposta v1 • Entregue pelo CMPCP • R$ 1.234,56"),
    ).toBeInTheDocument();
    expect(getOpportunityMock.mock.calls.length).toBeGreaterThan(chamadasIniciais);
  });

  it.each([
    ["propostas", "proposals-panel-stub"],
    ["documentos", "documents-panel-stub"],
  ])("CRM-ENT: a entrega recarrega a aba %s ao vivo (refreshKey muda)", async (aba, stub) => {
    mockSearchTab = aba;
    render(<OpportunityDetailPage />);
    expect(await screen.findByTestId(stub)).toHaveAttribute("data-refresh", "0");
    act(() => ao.evento?.());
    await waitFor(() => expect(screen.getByTestId(stub)).toHaveAttribute("data-refresh", "1"));
  });

  it("CRM-ENT: o resumo gravado antes ('Enviada') aparece como 'Entregue pelo CMPCP'", async () => {
    getOpportunityMock.mockReset().mockResolvedValue(
      buildOpportunity({
        latestProposalSummary: "Proposta v1 • Enviada • R$ 2.400,80 • Pre-Sales",
      }),
    );
    render(<OpportunityDetailPage />);
    expect(
      await screen.findByText("Proposta v1 • Entregue pelo CMPCP • R$ 2.400,80"),
    ).toBeInTheDocument();
  });

  it("sem ?tab= na URL continua abrindo a primeira aba — protege quem já usa o link de hoje", async () => {
    render(<OpportunityDetailPage />);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Visão geral" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
  });

  it("aba Visão geral mostra detalhes comerciais e riscos reais", async () => {
    getOpportunityMock
      .mockReset()
      .mockResolvedValue(buildOpportunity({ risks: ["Sem contato há 30 dias"] }));
    render(<OpportunityDetailPage />);

    await waitFor(() => expect(screen.getByText("Detalhes comerciais")).toBeInTheDocument());
    expect(screen.getByText("Nova venda")).toBeInTheDocument();
    expect(screen.getByText("Sem contato há 30 dias")).toBeInTheDocument();
    expect(screen.getByText("Enviar proposta")).toBeInTheDocument();
  });

  it("LOTE23: Confirmar fica desabilitado enquanto envia e o segundo clique não envia", async () => {
    const user = userEvent.setup();
    moveOpportunityStageMock.mockImplementation(() => new Promise(() => undefined));
    render(<OpportunityDetailPage />);
    await user.click(await screen.findByRole("button", { name: "Avançar" }));
    await user.dblClick(await screen.findByRole("button", { name: "Confirmar" }));
    expect(moveOpportunityStageMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Confirmando…" })).toBeDisabled();
  });

  it("avançar sempre pede confirmação antes de mover, mesmo sem requisito pendente (CMCRM-026)", async () => {
    const user = userEvent.setup();
    moveOpportunityStageMock.mockResolvedValue(
      buildOpportunity({ stageId: "stage-2", stageName: "Proposta" }),
    );
    render(<OpportunityDetailPage />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avançar" })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Avançar" }));

    await waitFor(() => expect(screen.getByText(/Confirmar mudança para/)).toBeInTheDocument());
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() =>
      expect(moveOpportunityStageMock).toHaveBeenCalledWith("opp-1", { stageId: "stage-2" }),
    );
  });

  it("segundo pipeline com etapas não interfere no Avançar do pipeline padrão (CMCRM-041)", async () => {
    const user = userEvent.setup();
    listPipelinesMock.mockReset().mockResolvedValue([
      buildPipeline({
        stages: [
          buildStage({
            id: "stage-1",
            pipelineId: "pipeline-1",
            key: "qualificacao",
            name: "Qualificação",
            order: 1,
          }),
          buildStage({ id: "stage-2", pipelineId: "pipeline-1", key: "proposta", order: 2 }),
        ],
      }),
      buildPipeline({
        id: "pipeline-2",
        name: "Pipeline de renovação",
        isDefault: false,
        dealType: "renovacao",
        stages: [
          buildStage({
            id: "stage-3",
            pipelineId: "pipeline-2",
            key: "outra-etapa",
            name: "Outra etapa",
            order: 1,
          }),
        ],
      }),
    ]);
    moveOpportunityStageMock.mockResolvedValue(
      buildOpportunity({ stageId: "stage-2", stageName: "Proposta" }),
    );
    render(<OpportunityDetailPage />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avançar" })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Avançar" }));
    await waitFor(() => expect(screen.getByText(/Confirmar mudança para/)).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() =>
      expect(moveOpportunityStageMock).toHaveBeenCalledWith("opp-1", { stageId: "stage-2" }),
    );
  });

  it("avançar com requisito pendente abre o formulário e só avança depois de preenchido", async () => {
    const user = userEvent.setup();
    getOpportunityMock.mockReset().mockResolvedValue(buildOpportunity({ nextAction: null }));
    listPipelinesMock.mockReset().mockResolvedValue([
      buildPipeline({
        stages: [
          buildStage({ id: "stage-1", key: "qualificacao", name: "Qualificação", order: 1 }),
          buildStage({ requiresNextAction: true }),
        ],
      }),
    ]);
    moveOpportunityStageMock.mockResolvedValue(
      buildOpportunity({ stageId: "stage-2", stageName: "Proposta" }),
    );
    render(<OpportunityDetailPage />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avançar" })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Avançar" }));

    await waitFor(() => expect(screen.getByText(/Confirmar mudança para/)).toBeInTheDocument());
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();
  });

  /** CMCRM-026: ganhar/perder só existiam arrastando o cartão no Kanban. */
  function buildPipelineComGanhaEPerdida() {
    return buildPipeline({
      stages: [
        buildStage({ id: "stage-1", key: "qualificacao", name: "Qualificação", order: 1 }),
        buildStage({ id: "stage-ganha", key: "ganha", name: "Ganha", type: "ganha", order: 2 }),
        buildStage({
          id: "stage-perdida",
          key: "perdida",
          name: "Perdida",
          type: "perdida",
          order: 3,
        }),
      ],
    });
  }

  it("em Somente Leitura, Avançar/Editar do detalhe ficam desabilitados com a dica (QA F4 r7)", async () => {
    definirModoDeBloqueio("read_only");
    render(<OpportunityDetailPage />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avançar" })).toBeInTheDocument(),
    );

    for (const nome of ["Avançar", "Editar"]) {
      const botao = screen.getByRole("button", { name: nome });
      expect(botao).toBeDisabled();
      expect(botao).toHaveAttribute("title", DICA_SOMENTE_LEITURA);
    }
  });

  it("em Somente Leitura, Ganhar/Perder do detalhe ficam desabilitados com a dica (QA F4 r7)", async () => {
    definirModoDeBloqueio("read_only");
    listPipelinesMock.mockReset().mockResolvedValue([buildPipelineComGanhaEPerdida()]);
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Ganhar" })).toBeInTheDocument());

    for (const nome of ["Ganhar", "Perder"]) {
      const botao = screen.getByRole("button", { name: nome });
      expect(botao).toBeDisabled();
      expect(botao).toHaveAttribute("title", DICA_SOMENTE_LEITURA);
    }
  });

  it("Ganhar pede valor e data de fechamento antes de mover para a etapa ganha (CMCRM-026/027)", async () => {
    const user = userEvent.setup();
    getOpportunityMock.mockReset().mockResolvedValue(buildOpportunity({ expectedCloseDate: null }));
    listPipelinesMock.mockReset().mockResolvedValue([buildPipelineComGanhaEPerdida()]);
    moveOpportunityStageMock.mockResolvedValue(
      buildOpportunity({ stageId: "stage-ganha", stageName: "Ganha", status: "ganha" }),
    );
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Ganhar" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Ganhar" }));
    await waitFor(() =>
      expect(screen.getByText("Data em que a venda foi fechada")).toBeInTheDocument(),
    );

    // CRM-NEG D1: o campo já abre com a data de hoje; sem data (apagada) não move.
    const dateInput = screen.getByLabelText("Data em que a venda foi fechada") as HTMLInputElement;
    expect(dateInput.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await user.clear(dateInput);
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();

    await user.type(dateInput, todayDateInputValue());
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() =>
      expect(moveOpportunityStageMock).toHaveBeenCalledWith("opp-1", {
        stageId: "stage-ganha",
        effectiveCloseDate: todayDateInputValue(),
      }),
    );
  });

  it("negócio ganho: o cartão Encerramento mostra a data de encerramento", async () => {
    getOpportunityMock.mockReset().mockResolvedValue(
      buildOpportunity({
        stageId: "stage-ganha",
        stageName: "Ganha",
        status: "ganha",
        stageType: "ganha",
        saleClosedAt: "2026-12-01T12:00:00.000Z",
      }),
    );
    listPipelinesMock.mockReset().mockResolvedValue([buildPipelineComGanhaEPerdida()]);
    render(<OpportunityDetailPage />);
    expect(await screen.findByText("Venda em 01/12/2026")).toBeInTheDocument();
  });

  it("CMPCP item 3: ?ganhar=1 abre o diálogo de ganho sem mover a etapa; só o Confirmar move", async () => {
    const user = userEvent.setup();
    mockSearchGanhar = true;
    listPipelinesMock.mockReset().mockResolvedValue([buildPipelineComGanhaEPerdida()]);
    moveOpportunityStageMock.mockResolvedValue(
      buildOpportunity({ stageId: "stage-ganha", stageName: "Ganha", status: "ganha" }),
    );
    render(<OpportunityDetailPage />);
    // o diálogo abre sozinho, sem clicar em "Ganhar"
    await waitFor(() =>
      expect(screen.getByText("Data em que a venda foi fechada")).toBeInTheDocument(),
    );
    // NADA de ganho automático: nenhuma mudança de etapa até o vendedor confirmar
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() =>
      expect(moveOpportunityStageMock).toHaveBeenCalledWith(
        "opp-1",
        expect.objectContaining({ stageId: "stage-ganha" }),
      ),
    );
  });

  it("HML85c: o diálogo de ganho é role=dialog modal rotulado, prende o foco, Esc cancela e devolve o foco", async () => {
    const user = userEvent.setup();
    listPipelinesMock.mockReset().mockResolvedValue([buildPipelineComGanhaEPerdida()]);
    render(<OpportunityDetailPage />);
    const ganhar = await screen.findByRole("button", { name: "Ganhar" });
    await user.click(ganhar);

    const dialogo = await screen.findByRole("dialog", { name: "Confirmar mudança para Ganha?" });
    expect(dialogo).toHaveAttribute("aria-modal", "true");
    expect(dialogo).toHaveAttribute("aria-labelledby");
    // o foco entra no diálogo ao abrir
    expect(dialogo).toContainElement(document.activeElement as HTMLElement);

    // Tab circula DENTRO do diálogo (mais passos que controles: nunca sai)
    for (let i = 0; i < 12; i += 1) {
      await user.tab();
      expect(dialogo).toContainElement(document.activeElement as HTMLElement);
    }
    await user.tab({ shift: true });
    expect(dialogo).toContainElement(document.activeElement as HTMLElement);

    // Esc cancela sem mover a etapa e devolve o foco a quem abriu
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Ganhar" })).toHaveFocus());
  });

  it("CMPCP item 3: ?ganhar=1 em oportunidade já ganha é ignorado (sem diálogo, sem mover)", async () => {
    mockSearchGanhar = true;
    listPipelinesMock.mockReset().mockResolvedValue([buildPipelineComGanhaEPerdida()]);
    getOpportunityMock
      .mockReset()
      .mockResolvedValue(
        buildOpportunity({ stageId: "stage-ganha", stageName: "Ganha", status: "ganha" }),
      );
    render(<OpportunityDetailPage />);
    expect((await screen.findAllByText(/Expansão Empresa Azul/)).length).toBeGreaterThan(0);
    // oportunidade já ganha: pedido ignorado, sem diálogo e sem mover
    expect(screen.queryByText("Data em que a venda foi fechada")).not.toBeInTheDocument();
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();
  });

  it("Perder pede motivo antes de mover para a etapa perdida (CMCRM-026)", async () => {
    const user = userEvent.setup();
    listPipelinesMock.mockReset().mockResolvedValue([buildPipelineComGanhaEPerdida()]);
    moveOpportunityStageMock.mockResolvedValue(
      buildOpportunity({ stageId: "stage-perdida", stageName: "Perdida", status: "perdida" }),
    );
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Perder" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Perder" }));
    await waitFor(() => expect(screen.getByText("Motivo da perda")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(moveOpportunityStageMock).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Motivo da perda"), "Perdeu para concorrente");
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() =>
      expect(moveOpportunityStageMock).toHaveBeenCalledWith("opp-1", {
        stageId: "stage-perdida",
        expectedCloseDate: expect.stringMatching(/T00:00:00\.000Z$/),
        outcomeReason: "Perdeu para concorrente",
      }),
    );
  });

  it("segundo pipeline não oferece Ganhar/Perder da oportunidade de outro pipeline (CMCRM-026/041)", async () => {
    listPipelinesMock.mockReset().mockResolvedValue([
      buildPipeline({
        stages: [buildStage({ id: "stage-1", key: "qualificacao", order: 1 })],
      }),
      buildPipeline({
        id: "pipeline-2",
        name: "Pipeline de renovação",
        isDefault: false,
        dealType: "renovacao",
        stages: [
          buildStage({
            id: "stage-ganha-outro",
            pipelineId: "pipeline-2",
            key: "ganha",
            type: "ganha",
            order: 1,
          }),
        ],
      }),
    ]);
    render(<OpportunityDetailPage />);
    await waitFor(() =>
      expect(screen.getByText("Expansão Empresa Azul · Empresa Azul")).toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: "Ganhar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Perder" })).not.toBeInTheDocument();
  });

  it("?acao=1 do Meu Dia abre o formulário e salva a próxima ação", async () => {
    mockSearchAcao = true;
    const user = userEvent.setup();
    updateOpportunityMock.mockResolvedValue(buildOpportunity({ nextAction: "Ligar na sexta" }));
    render(<OpportunityDetailPage />);
    const campo = await screen.findByLabelText("O que fazer");
    await user.clear(campo);
    await user.type(campo, "Ligar na sexta");
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(updateOpportunityMock).toHaveBeenCalledWith(
        "opp-1",
        expect.objectContaining({ nextAction: "Ligar na sexta" }),
      ),
    );
    expect(screen.queryByLabelText("O que fazer")).not.toBeInTheDocument();
    mockSearchAcao = undefined;
  });

  it("chave válida com o interruptor desligado mostra as abas CMPCP e Mensagens", async () => {
    sessao.interruptor = false;
    render(<OpportunityDetailPage />);
    expect(await screen.findByRole("tab", { name: "CMPCP" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Mensagens" })).toBeInTheDocument();
    sessao.interruptor = true;
  });

  it("sem chave e sem demanda, o negócio não mostra as abas CMPCP e Mensagens", async () => {
    cmpcp.integrado = false;
    render(<OpportunityDetailPage />);
    await screen.findByRole("tab", { name: "Documentos" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("tab", { name: "CMPCP" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Mensagens" })).not.toBeInTheDocument();
    cmpcp.integrado = true;
  });

  it("sem chave e com demanda, as abas ficam para leitura", async () => {
    cmpcp.integrado = false;
    cmpcp.demandas = 1;
    render(<OpportunityDetailPage />);
    expect(await screen.findByRole("tab", { name: "CMPCP" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Mensagens" })).toBeInTheDocument();
    cmpcp.integrado = true;
    cmpcp.demandas = 0;
  });

  it("Editar salva nome/valor/origem via updateOpportunity, sem tocar dono nem pipeline (CMCRM-026)", async () => {
    const user = userEvent.setup();
    updateOpportunityMock.mockResolvedValue(
      buildOpportunity({ name: "Expansão Empresa Azul (revisada)", value: "75000" }),
    );
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Editar" })).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Editar" }));
    await waitFor(() => expect(screen.getByText("Editar oportunidade")).toBeInTheDocument());

    const nameInput = screen.getByLabelText("Nome");
    await user.clear(nameInput);
    await user.type(nameInput, "Expansão Empresa Azul (revisada)");
    const valueInput = screen.getByLabelText("Valor");
    await user.clear(valueInput);
    await user.type(valueInput, "75000");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() =>
      expect(updateOpportunityMock).toHaveBeenCalledWith("opp-1", {
        name: "Expansão Empresa Azul (revisada)",
        origin: "Indicação",
        value: 75000,
      }),
    );
    expect(screen.queryByText("Editar oportunidade")).not.toBeInTheDocument();
  });

  it("mover para outro pipeline chama rerouteOpportunity quando o tipo não bate", async () => {
    const user = userEvent.setup();
    listPipelinesMock
      .mockReset()
      .mockResolvedValue([
        buildPipeline(),
        buildPipeline({ id: "pipeline-2", name: "Pipeline de renovação", dealType: "renovacao" }),
      ]);
    getOpportunityMock.mockReset().mockResolvedValue(buildOpportunity({ dealType: "renovacao" }));
    rerouteOpportunityMock.mockResolvedValue(
      buildOpportunity({ dealType: "renovacao", pipelineId: "pipeline-2" }),
    );
    render(<OpportunityDetailPage />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Mover para Pipeline de renovação" }),
      ).toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "Mover para Pipeline de renovação" }));

    await waitFor(() => expect(rerouteOpportunityMock).toHaveBeenCalledWith("opp-1"));
  });

  it("aba Comunicações lista as conversas vinculadas e navega ao clicar", async () => {
    const user = userEvent.setup();
    render(<OpportunityDetailPage />);
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Comunicações" })).toBeInTheDocument(),
    );
    await user.click(screen.getByRole("tab", { name: "Comunicações" }));
    await waitFor(() => expect(screen.getByText("Conversas vinculadas")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /Carlos Comprador/ }));
    expect(navigateMock).toHaveBeenCalledWith({ to: "/app/communications" });
  });

  it("aba Reuniões lista as reuniões vinculadas e navega ao clicar", async () => {
    const user = userEvent.setup();
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Reuniões" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Reuniões" }));
    await waitFor(() => expect(screen.getByText("Nota de voz")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /Reunião de descoberta/ }));
    expect(navigateMock).toHaveBeenCalledWith({ to: "/app/meetings/meeting-1" });
  });

  /*
   * F4 do doc 16 (D21). O que este teste afirma, e por que ele é sobre a Visão geral e não sobre a
   * trilha isolada: o vendedor abre a oportunidade e o valor que ele digitou está diferente. A
   * pergunta dele é "quem mudou isso?", e a resposta precisa estar na MESMA tela, ao lado do
   * número — não atrás de mais um clique.
   */
  it("a Visão geral explica o valor: a trilha mostra de quanto para quanto, por quem e de onde", async () => {
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByTestId("trilha-de-valor")).toBeInTheDocument());
    const trilha = screen.getByTestId("trilha-de-valor");
    // O valor INTEIRO, e não a forma abreviada que o resto do app usa: numa trilha que existe para
    // mostrar mudança, "R$ 100mil → R$ 100mil" seria uma linha que não mostra mudança nenhuma.
    expect(trilha.textContent).toContain("125.000,00");
    expect(trilha.textContent).toContain("100.000,00");
    // A ORIGEM em português, e não o valor cru do banco: "proposal" não diz nada a quem vende.
    expect(trilha.textContent).toContain("proposta do CMPCP");
    expect(trilha.textContent).toContain("Ana (CMPCP)");
    // A etapa é a do INSTANTE do fato — é esse par (valor, etapa daquele momento) que sustenta o KPI.
    expect(trilha.textContent).toContain("Negociação");
  });

  it("aba Histórico mostra as entradas reais de auditoria", async () => {
    const user = userEvent.setup();
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));

    await waitFor(() => expect(screen.getByText("Histórico de alterações")).toBeInTheDocument());
    expect(screen.getByText("Ana Vendas")).toBeInTheDocument();
  });

  it("aba Histórico mostra 'Automático (sistema)' para ator nulo, sem afirmar integração CMPCP (U-INT-14-cmcrm-ATOR, resto do INT-021)", async () => {
    const user = userEvent.setup();
    listAuditLogMock.mockReset().mockResolvedValue({
      items: [buildAuditEntry({ actorUserId: null, actorUserName: null })],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));

    await waitFor(() => expect(screen.getByText("Histórico de alterações")).toBeInTheDocument());
    const ator = screen.getByText("Automático (sistema)");
    expect(ator).toBeInTheDocument();
    // A linha do histórico não pode afirmar "integração CMPCP": actorUserId nulo também
    // cobre qualquer outra escrita sem ator humano, não só a da integração.
    expect(ator.closest("div")?.textContent).not.toContain("CMPCP");
  });

  it("aba Histórico resolve stage_id para o nome real da etapa, nunca o UUID cru (U-INT-14-cmcrm, INT-021)", async () => {
    const user = userEvent.setup();
    listAuditLogMock.mockReset().mockResolvedValue({
      items: [
        buildAuditEntry({
          actorUserId: null,
          actorUserName: null,
          changes: { old: { stage_id: "stage-1" }, new: { stage_id: "stage-2" } },
        }),
      ],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));

    await waitFor(() => expect(screen.getByText("Histórico de alterações")).toBeInTheDocument());
    // CMCRM-009 (QA F4, reteste R4): `summarizeChanges` passou a traduzir a CHAVE do diff
    // (`stage_id` → "Etapa") — esta asserção usava a chave crua só para localizar a linha;
    // agora localiza pelo rótulo pt-BR, e o UUID continua resolvido para o nome real da etapa.
    const entrada = screen.getByText(/Etapa:/);
    expect(entrada.textContent).toContain("Qualificação");
    expect(entrada.textContent).toContain("Proposta");
    expect(entrada.textContent).not.toContain("stage_id");
    expect(entrada.textContent).not.toContain("stage-1");
    expect(entrada.textContent).not.toContain("stage-2");
  });

  it("aba Histórico mostra a reabertura com o desfecho anterior e o motivo da perda (CRM-G3b)", async () => {
    const user = userEvent.setup();
    listOpportunityReopeningsMock.mockReset().mockResolvedValue([
      {
        id: "r1",
        previousStatus: "perdida",
        previousOutcomeReason: "Perdeu para concorrente",
        fromStageId: "stage-2",
        toStageId: "stage-1",
        changedByUserId: "u1",
        changedByName: "Ana Gestora",
        changedAt: "2026-12-07T12:00:00.000Z",
      },
    ]);
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));
    const linha = await screen.findByTestId("reopening-row");
    expect(linha.textContent).toContain("Ana Gestora");
    expect(linha.textContent).toContain("era perdida");
    expect(linha.textContent).toContain("Motivo da perda: Perdeu para concorrente");
  });

  it("CRM-CADEIA: o vendedor (sem a trilha técnica) vê a linha do tempo do negócio na aba Histórico", async () => {
    sessao.role = "member";
    const user = userEvent.setup();
    listOpportunityTimelineMock.mockReset().mockResolvedValue({
      items: [
        {
          id: "t1",
          at: "2026-12-14T12:00:00.000Z",
          kind: "proposta_enviada",
          title: "Proposta v1 enviada ao cliente",
          detail: "BRL 9.000",
          actorName: "Ana Vendedora",
        },
        {
          id: "t2",
          at: "2026-12-14T10:00:00.000Z",
          kind: "criada",
          title: "Oportunidade criada pelo CMPCP",
          detail: null,
          actorName: null,
        },
      ],
    });
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));
    const linhas = await screen.findAllByTestId("timeline-row");
    expect(linhas).toHaveLength(2);
    expect(linhas[0]!.textContent).toContain("Proposta v1 enviada ao cliente");
    expect(linhas[0]!.textContent).toContain("Ana Vendedora");
    expect(linhas[1]!.textContent).toContain("Automático (sistema)");
    expect(listAuditLogMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Restrito ao Administrador da Organização")).not.toBeInTheDocument();
  });

  it("CRM-CADEIA: o Administrador vê a linha do tempo e também a trilha completa", async () => {
    const user = userEvent.setup();
    listOpportunityTimelineMock.mockReset().mockResolvedValue({
      items: [
        {
          id: "t1",
          at: "2026-12-14T12:00:00.000Z",
          kind: "ganha",
          title: "Oportunidade marcada como ganha",
          detail: null,
          actorName: "Ana",
        },
      ],
    });
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));
    expect(await screen.findByTestId("timeline-row")).toBeInTheDocument();
    await waitFor(() => expect(listAuditLogMock).toHaveBeenCalled());
  });

  it("CRM-AUD: perfil sem a permissão não chama /audit-log e a aba Histórico mostra a mensagem de acesso restrito (nunca em branco)", async () => {
    sessao.role = "member";
    const user = userEvent.setup();
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));

    expect(listAuditLogMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Histórico de alterações")).not.toBeInTheDocument();
    expect(screen.getByText(HISTORICO_RESTRITO_TITULO)).toBeInTheDocument();
    expect(screen.getByText(HISTORICO_RESTRITO_DESCRICAO)).toBeInTheDocument();
  });

  it("CRM-AUD: Administrador pede a trilha da oportunidade", async () => {
    render(<OpportunityDetailPage />);
    await waitFor(() =>
      expect(listAuditLogMock).toHaveBeenCalledWith({
        entityTable: "opportunities",
        entityId: "opp-1",
      }),
    );
  });

  it("aba Histórico restrita mostra estado de acesso negado quando 403", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import("../../api/client.js");
    listAuditLogMock.mockReset().mockRejectedValue(new ApiError(403, "Forbidden"));
    render(<OpportunityDetailPage />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Histórico" })).toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "Histórico" }));

    await waitFor(() =>
      expect(screen.getByText("Restrito ao Administrador da Organização")).toBeInTheDocument(),
    );
  });
});
