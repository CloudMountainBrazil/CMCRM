import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import type { PipelineDto, PipelineStageDto } from "../../api/pipelines.js";

const { listOpportunitiesMock, listPipelinesMock, getPipelineRiskMock, moveStageMock } = vi.hoisted(
  () => ({
    listOpportunitiesMock: vi.fn(),
    listPipelinesMock: vi.fn(),
    getPipelineRiskMock: vi.fn(),
    moveStageMock: vi.fn(),
  }),
);

vi.mock("../../api/opportunities.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/opportunities.js")>();
  return {
    ...actual,
    listOpportunities: listOpportunitiesMock,
    moveOpportunityStage: moveStageMock,
  };
});
vi.mock("../../api/loss-reasons.js", () => ({ listLossReasons: () => Promise.resolve([]) }));
vi.mock("../../api/pipelines.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/pipelines.js")>();
  return { ...actual, listPipelines: listPipelinesMock };
});
vi.mock("../../api/analytics.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/analytics.js")>();
  return { ...actual, getPipelineRisk: getPipelineRiskMock };
});

const { todayDateInputValue } = await import("./format.js");
const { OpportunitiesPage } = await import("./OpportunitiesPage.js");

function stage(overrides: Partial<PipelineStageDto>): PipelineStageDto {
  return {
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
    ...overrides,
  };
}

const pipeline: PipelineDto = {
  id: "pipeline-1",
  name: "Comercial",
  dealType: "nova_venda",
  isDefault: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  stages: [
    stage({}),
    stage({ id: "stage-2", key: "ganha", name: "Ganha", order: 2, type: "ganha" }),
  ],
};

function opportunity(expectedCloseDate: string | null): OpportunityListItemDto {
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
    expectedCloseDate,
    probability: 60,
    nextAction: "Enviar proposta",
    nextActionDate: null,
    outcomeReason: null,
    latestProposalSummary: null,
    risks: [],
    lastContactAt: "2026-08-14T12:00:00.000Z",
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-14T12:00:00.000Z",
    customFields: {},
  };
}

/**
 * CRM-NEG D1 (HML58, D5): arrastar para "Ganha" sem data de fechamento dava 400 e nenhum
 * formulário pedia a data. Agora ganhar SEMPRE abre o diálogo com o campo (padrão: hoje).
 */
describe("OpportunitiesPage — CRM-NEG D1 (ganhar pede a data de fechamento)", () => {
  function preparar(expectedCloseDate: string | null) {
    listOpportunitiesMock.mockReset();
    listPipelinesMock.mockResolvedValue([pipeline]);
    listOpportunitiesMock.mockResolvedValue([opportunity(expectedCloseDate)]);
    getPipelineRiskMock.mockResolvedValue({
      items: [],
      totalValueAtRisk: 0,
      valueAtRiskBySeverity: {},
      countsBySeverity: {},
      historyAvailable: true,
    });
    moveStageMock
      .mockReset()
      .mockResolvedValue({ ...opportunity("2026-12-07"), stageId: "stage-2" });
  }

  async function abrir(expectedCloseDate: string | null, etapa: "Ganha" | "Perdida") {
    preparar(expectedCloseDate);
    if (etapa === "Perdida") {
      listPipelinesMock.mockResolvedValue([
        {
          ...pipeline,
          stages: [
            stage({}),
            stage({ id: "stage-3", key: "perdida", name: "Perdida", order: 2, type: "perdida" }),
          ],
        },
      ]);
    }
    render(<OpportunitiesPage />);
    const card = await screen.findByRole("group", { name: /Expansão Empresa Azul/ });
    fireEvent.keyDown(card, { key: "ArrowRight" });
    return screen.findByRole("dialog", { name: `Mover para ${etapa}` });
  }

  const abrirDialogoDeGanho = (data: string | null) => abrir(data, "Ganha");

  it("sem data: abre o formulário com hoje como padrão e grava com a data informada", async () => {
    await abrirDialogoDeGanho(null);
    const campo = screen.getByLabelText("Data em que a venda foi fechada") as HTMLInputElement;
    expect(campo.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    fireEvent.change(campo, { target: { value: "2020-12-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar e avançar" }));
    expect(moveStageMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Justificativa"), {
      target: { value: "Contrato antigo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar e avançar" }));
    await waitFor(() => expect(moveStageMock).toHaveBeenCalledTimes(1));
    expect(moveStageMock).toHaveBeenCalledWith("opp-1", {
      stageId: "stage-2",
      effectiveCloseDate: "2020-12-15",
      justification: "Contrato antigo",
    });
  });

  it("com previsão futura gravada: sugere hoje, nunca a previsão", async () => {
    await abrirDialogoDeGanho("2099-01-31T00:00:00.000Z");
    const campo = screen.getByLabelText("Data em que a venda foi fechada") as HTMLInputElement;
    expect(campo.value).toBe(todayDateInputValue());
    expect(screen.queryByText(/está no futuro/)).toBeNull();
    expect(moveStageMock).not.toHaveBeenCalled();
  });

  it("data futura da venda: avisa e não grava", async () => {
    await abrirDialogoDeGanho(null);
    fireEvent.change(screen.getByLabelText("Data em que a venda foi fechada"), {
      target: { value: "2099-01-31" },
    });
    expect(screen.getByText(/não pode ser no futuro/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Salvar e avançar" }));
    expect(moveStageMock).not.toHaveBeenCalled();
  });

  it("perder também pede a data, sugerindo hoje", async () => {
    await abrir("2099-01-31T00:00:00.000Z", "Perdida");
    const campo = screen.getByLabelText("Data de fechamento") as HTMLInputElement;
    expect(campo.value).toBe(todayDateInputValue());
    fireEvent.change(await screen.findByLabelText("Motivo da perda"), {
      target: { value: "Preço" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar e avançar" }));
    await waitFor(() => expect(moveStageMock).toHaveBeenCalledTimes(1));
    expect(moveStageMock).toHaveBeenCalledWith("opp-1", {
      stageId: "stage-3",
      expectedCloseDate: `${todayDateInputValue()}T00:00:00.000Z`,
      outcomeReason: "Preço",
    });
  });

  it("é uma janela sobre o quadro: as colunas continuam na tela", async () => {
    await abrirDialogoDeGanho(null);
    expect(screen.getByRole("group", { name: /Expansão Empresa Azul/, hidden: true })).toBeTruthy();
  });

  it("arrastar com o mouse desenha o cartão solto, fora da coluna", async () => {
    preparar(null);
    render(<OpportunitiesPage />);
    const card = await screen.findByRole("group", { name: /Expansão Empresa Azul/ });
    expect(screen.queryByTestId("cartao-arrastado")).toBeNull();
    fireEvent.mouseDown(card, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(document, { clientX: 60, clientY: 60 });
    expect(await screen.findByTestId("cartao-arrastado")).toBeTruthy();
    fireEvent.mouseUp(document);
  });

  it("buscar não desmonta a caixa: o foco continua nela", async () => {
    preparar(null);
    render(<OpportunitiesPage />);
    const busca = await screen.findByRole("searchbox", { name: "Buscar oportunidades" });
    busca.focus();
    fireEvent.change(busca, { target: { value: "E" } });
    expect(document.activeElement).toBe(busca);
    await waitFor(() => expect(listOpportunitiesMock).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("searchbox", { name: "Buscar oportunidades" })).toBe(busca);
    expect(document.activeElement).toBe(busca);
  });
});
