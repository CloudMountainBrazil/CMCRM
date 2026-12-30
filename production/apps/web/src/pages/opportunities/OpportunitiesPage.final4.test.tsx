import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import type { PipelineDto } from "../../api/pipelines.js";

const { listOpportunitiesMock, listPipelinesMock, getPipelineRiskMock } = vi.hoisted(() => ({
  listOpportunitiesMock: vi.fn(),
  listPipelinesMock: vi.fn(),
  getPipelineRiskMock: vi.fn(),
}));

vi.mock("../../api/opportunities.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/opportunities.js")>();
  return { ...actual, listOpportunities: listOpportunitiesMock };
});

vi.mock("../../api/pipelines.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/pipelines.js")>();
  return { ...actual, listPipelines: listPipelinesMock };
});

vi.mock("../../api/analytics.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/analytics.js")>();
  return { ...actual, getPipelineRisk: getPipelineRiskMock };
});

const { OpportunitiesPage } = await import("./OpportunitiesPage.js");
const { OpportunityQuickView } = await import("./OpportunityQuickView.js");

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

function buildPipeline(): PipelineDto {
  return {
    id: "pipeline-1",
    name: "Comercial",
    dealType: "nova_venda",
    isDefault: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    stages: [
      {
        id: "stage-1",
        pipelineId: "pipeline-1",
        key: "qualificacao",
        name: "Qualificação",
        order: 1,
        type: "aberta",
        tone: null,
        description: null,
        entryCriteria: null,
        exitTrigger: null,
        suggestedProbability: null,
        requiresNextAction: false,
        requiresExpectedCloseDate: false,
        isActive: true,
      },
    ],
  };
}

/**
 * CRM-FINAL4 (reteste HML66b, proposta v3 em USD aprovada nas duas etapas).
 * D1: a gaveta mostrava "Proposta v3 • Rascunho" com a proposta "Aprovada no CMPCP" — o resumo
 * é texto gravado e só conhece o envelope; o estado vivo é o MESMO da aba Propostas.
 * D2: "Valor aberto" somava R$ 50.000 e US$ 1.800 como uma moeda só.
 */
describe("CRM-FINAL4 D1 — gaveta (resumo) usa o estado vivo do CMPCP", () => {
  function gaveta(over: Partial<OpportunityListItemDto>) {
    render(
      <OpportunityQuickView
        opportunity={buildOpportunity(over)}
        open={true}
        onOpenChange={vi.fn()}
        triggerRef={{ current: null }}
      />,
    );
  }

  it("proposta aprovada no CMPCP mostra 'Aprovada no CMPCP', não 'Rascunho'", () => {
    gaveta({
      latestProposalSummary: "Proposta v3 • Rascunho • US$ 1.800,00 • Pre-Sales",
      latestProposalPresalesEstado: "approved",
    });
    expect(screen.getByText("Proposta v3 • Aprovada no CMPCP • US$ 1.800,00")).toBeInTheDocument();
    expect(screen.queryByText(/Rascunho/)).not.toBeInTheDocument();
  });

  it("proposta nascida no CRM (sem estado do CMPCP) segue como foi gravada", () => {
    gaveta({ latestProposalSummary: "Proposta v1 • Rascunho • R$ 100,00" });
    expect(screen.getByText("Proposta v1 • Rascunho • R$ 100,00")).toBeInTheDocument();
  });
});

describe("CRM-FINAL4 D2 — 'Valor aberto' nunca soma moedas diferentes", () => {
  it("uma oportunidade em BRL e outra em USD: um total por moeda, sem a soma", async () => {
    listPipelinesMock.mockResolvedValue([buildPipeline()]);
    listOpportunitiesMock.mockResolvedValue([
      buildOpportunity({ id: "opp-1", value: "50000", currency: "BRL" }),
      buildOpportunity({ id: "opp-2", value: "1800", currency: "USD" }),
    ]);
    getPipelineRiskMock.mockResolvedValue({
      items: [],
      totalValueAtRisk: 0,
      valueAtRiskBySeverity: {},
      countsBySeverity: {},
      historyAvailable: true,
    });

    render(<OpportunitiesPage />);

    // O KPI "Valor aberto" e o total da coluna do Kanban: os dois por moeda.
    await waitFor(() => {
      expect(screen.getAllByText(/R\$ 50 mil · US\$\s1\.800,00/).length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.queryByText(/51,8 mil|51\.800/)).not.toBeInTheDocument();
  });
});

describe("trab3 G3 — o Kanban diz que mostra um funil só", () => {
  it("com negócio em outro funil, a tela nomeia o funil e rotula o total", async () => {
    const outro = { ...buildPipeline(), id: "pipeline-2", name: "Renovações", isDefault: false };
    listPipelinesMock.mockResolvedValue([buildPipeline(), { ...outro, stages: [] }]);
    listOpportunitiesMock.mockResolvedValue([
      buildOpportunity({ id: "opp-1" }),
      buildOpportunity({ id: "opp-2", pipelineId: "pipeline-2", stageId: "stage-9" }),
    ]);
    getPipelineRiskMock.mockResolvedValue({
      items: [],
      totalValueAtRisk: 0,
      valueAtRiskBySeverity: {},
      countsBySeverity: {},
      historyAvailable: true,
    });

    render(<OpportunitiesPage />);

    // A primeira carga da página passa de 1 s (padrão do findByText) com a máquina ocupada.
    expect(
      await screen.findByText(
        /O Kanban mostra só o funil Comercial\. .*outros funis: 1\./,
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Valor aberto (todos os funis)")).toBeInTheDocument();
  });
});
