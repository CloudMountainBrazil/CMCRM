import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import type { PipelineDto } from "../../api/pipelines.js";
import type { PipelineRiskDto } from "../../api/analytics.js";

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

function buildRiskItem(id: string): PipelineRiskDto["items"][number] {
  return {
    id,
    name: `Risco ${id}`,
    value: 1000,
    companyId: "company-1",
    companyName: "Empresa Azul",
    stageName: "Qualificação",
    ownerUserId: "user-1",
    ownerName: "Ana Vendas",
    expectedCloseDate: null,
    daysInStage: null,
    severity: "alto",
    score: 5,
    factors: [],
    riskLevel: "alto",
    reasons: [],
  };
}

/**
 * CMCRM-013: `OpportunitiesPage` não pode mais recalcular "Em risco" com a heurística local
 * (`opportunityRiskLevel` em format.ts, que devolve "none" só para `stageKey === "novo-lead"`) —
 * tem que consumir o MESMO número que `GET /analytics/pipeline-risk` dá a Relatórios
 * (`assessOpportunityRisk`, risk-assessment.ts). Das 3 abertas abaixo, só "opp-1" conta pela
 * heurística local (as outras duas são `novo-lead`, que a heurística local trata como "none") —
 * reproduz o "1 de 3" do achado. Se o conserto for revertido, a tela volta a mostrar "1 de 3
 * abertas" em vez do "3 de 3" que o servidor diz.
 */
describe("OpportunitiesPage — CMCRM-013 (Em risco)", () => {
  it("mostra a contagem de risco do servidor, não a heurística local", async () => {
    listPipelinesMock.mockResolvedValue([buildPipeline()]);
    listOpportunitiesMock.mockResolvedValue([
      buildOpportunity({ id: "opp-1" }),
      buildOpportunity({ id: "opp-2", stageKey: "novo-lead" }),
      buildOpportunity({ id: "opp-3", stageKey: "novo-lead" }),
    ]);
    getPipelineRiskMock.mockResolvedValue({
      items: [buildRiskItem("opp-1"), buildRiskItem("opp-2"), buildRiskItem("opp-3")],
      totalValueAtRisk: 3000,
      valueAtRiskBySeverity: { alto: 3000 },
      countsBySeverity: { alto: 3 },
      historyAvailable: true,
    });

    render(<OpportunitiesPage />);

    await waitFor(() => {
      expect(screen.getByText("3 de 3 abertas")).toBeInTheDocument();
    });
  });

  it("CRM-FINAL1 D6: com a lista filtrada, o risco conta só as abertas DA lista (nunca acima de 100%)", async () => {
    listPipelinesMock.mockResolvedValue([buildPipeline()]);
    listOpportunitiesMock.mockResolvedValue([
      buildOpportunity({ id: "opp-1" }),
      buildOpportunity({ id: "opp-2" }),
      buildOpportunity({ id: "opp-3" }),
      buildOpportunity({ id: "opp-4" }),
    ]);
    const fora = Array.from({ length: 19 }, (_, i) => buildRiskItem(`fora-${i}`));
    getPipelineRiskMock.mockResolvedValue({
      items: [buildRiskItem("opp-1"), ...fora],
      totalValueAtRisk: 3000,
      valueAtRiskBySeverity: { alto: 3000 },
      countsBySeverity: { alto: 20 },
      historyAvailable: true,
    });

    render(<OpportunitiesPage />);

    await waitFor(() => {
      expect(screen.getByText("1 de 4 abertas")).toBeInTheDocument();
    });
    expect(screen.queryByText(/475/)).toBeNull();
  });
});
