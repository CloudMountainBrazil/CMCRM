import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "../../api/client.js";
import type { EnrichmentSuggestionDto } from "../../api/opportunity-enrichment-suggestions.js";

const { listMock, decideMock, undoMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  decideMock: vi.fn(),
  undoMock: vi.fn(),
}));

vi.mock("../../api/opportunity-enrichment-suggestions.js", () => ({
  listEnrichmentSuggestions: listMock,
  decideEnrichmentSuggestion: decideMock,
  undoEnrichmentSuggestion: undoMock,
}));

const { EnrichmentSuggestionsPanel } = await import("./EnrichmentSuggestionsPanel.js");

function buildSuggestion(
  overrides: Partial<EnrichmentSuggestionDto> = {},
): EnrichmentSuggestionDto {
  return {
    id: "sugestao-1",
    field: "vertical",
    value: "Saúde",
    currentValue: null,
    status: "sugerido",
    source: "ia",
    model: "gpt-5",
    documentId: "doc-1",
    aiRunId: "run-1",
    previousValue: null,
    reviewedByUserId: null,
    reviewedAt: null,
    createdAt: "2026-10-29T12:00:00.000Z",
    ...overrides,
  };
}

/**
 * Fase 2 do roadmap, tarefa C2 — tela de revisão do enriquecimento da oportunidade por
 * edital. Catálogo local consultado antes de escrever teste novo: mesmo padrão de mock
 * hoisted de `OpportunityProductsPanel.test.tsx`/`OpportunityMessagingPanel.test.tsx`.
 */
describe("EnrichmentSuggestionsPanel (Fase 2, tarefa C2)", () => {
  beforeEach(() => {
    listMock.mockReset();
    decideMock.mockReset();
    undoMock.mockReset();
  });

  it("sem sugestão nenhuma mostra o estado vazio", async () => {
    listMock.mockResolvedValue({ canDecide: true, suggestions: [] });
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await waitFor(() =>
      expect(screen.getByText("Nenhuma sugestão de enriquecimento ainda")).toBeInTheDocument(),
    );
  });

  it("erro na busca aparece como erro — nunca como lista vazia (achado C10)", async () => {
    listMock.mockRejectedValue(new ApiError(500, "falha ao buscar sugestões"));
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await waitFor(() => expect(screen.getByText("falha ao buscar sugestões")).toBeInTheDocument());
    expect(screen.queryByText("Nenhuma sugestão de enriquecimento ainda")).not.toBeInTheDocument();
  });

  it("pendente com campo vazio mostra atual × sugerido e os botões de decisão quando canDecide", async () => {
    listMock.mockResolvedValue({
      canDecide: true,
      suggestions: [buildSuggestion({ currentValue: null })],
    });
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);

    const card = await screen.findByTestId("enrichment-suggestion-card");
    expect(card).toHaveTextContent("campo vazio hoje");
    expect(card).toHaveTextContent("Saúde");
    expect(screen.getByRole("button", { name: "Aceitar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rejeitar" })).toBeInTheDocument();
  });

  it("pendente com campo preenchido mostra o valor atual, não só o sugerido", async () => {
    listMock.mockResolvedValue({
      canDecide: true,
      suggestions: [buildSuggestion({ currentValue: "Varejo" })],
    });
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    const card = await screen.findByTestId("enrichment-suggestion-card");
    expect(card).toHaveTextContent("Varejo");
    expect(card).toHaveTextContent("Saúde");
  });

  it("usuário sem permissão de editar não vê os botões de decisão (decisão C2-2)", async () => {
    listMock.mockResolvedValue({ canDecide: false, suggestions: [buildSuggestion()] });
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await screen.findByTestId("enrichment-suggestion-card");
    expect(screen.queryByRole("button", { name: "Aceitar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rejeitar" })).not.toBeInTheDocument();
    expect(screen.getByText("Só quem edita esta oportunidade pode decidir.")).toBeInTheDocument();
  });

  it("aceita uma sugestão pendente e recarrega a lista", async () => {
    const user = userEvent.setup();
    listMock
      .mockResolvedValueOnce({ canDecide: true, suggestions: [buildSuggestion()] })
      .mockResolvedValueOnce({
        canDecide: true,
        suggestions: [buildSuggestion({ status: "aceito", reviewedByUserId: "user-1" })],
      });
    decideMock.mockResolvedValue(buildSuggestion({ status: "aceito" }));

    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await screen.findByRole("button", { name: "Aceitar" });
    await user.click(screen.getByRole("button", { name: "Aceitar" }));

    expect(decideMock).toHaveBeenCalledWith("opp-1", "sugestao-1", "aceito");
    await waitFor(() => expect(screen.getByText("Aceito")).toBeInTheDocument());
  });

  it("aceita com desfazer disponível, e desfazer volta a sugestão para pendente", async () => {
    const user = userEvent.setup();
    listMock
      .mockResolvedValueOnce({
        canDecide: true,
        suggestions: [buildSuggestion({ status: "aceito", previousValue: "Varejo" })],
      })
      .mockResolvedValueOnce({
        canDecide: true,
        suggestions: [buildSuggestion({ status: "sugerido" })],
      });
    undoMock.mockResolvedValue(buildSuggestion({ status: "sugerido" }));

    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await user.click(await screen.findByRole("button", { name: "Desfazer" }));

    expect(undoMock).toHaveBeenCalledWith("opp-1", "sugestao-1");
    await waitFor(() => expect(screen.getByText("Pendente")).toBeInTheDocument());
  });

  it("rejeitada e superada aparecem com o selo correspondente, sem botão de ação", async () => {
    listMock.mockResolvedValue({
      canDecide: true,
      suggestions: [
        buildSuggestion({ id: "s-rejeitada", status: "rejeitado" }),
        buildSuggestion({ id: "s-superada", status: "superada" }),
      ],
    });
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await waitFor(() => expect(screen.getByText("Rejeitado")).toBeInTheDocument());
    expect(screen.getByText("Superada")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aceitar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
  });
});
