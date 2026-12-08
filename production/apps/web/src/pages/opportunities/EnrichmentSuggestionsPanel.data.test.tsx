import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { EnrichmentSuggestionDto } from "../../api/opportunity-enrichment-suggestions.js";

const { listMock } = vi.hoisted(() => ({ listMock: vi.fn() }));

vi.mock("../../api/opportunity-enrichment-suggestions.js", () => ({
  listEnrichmentSuggestions: listMock,
  decideEnrichmentSuggestion: vi.fn(),
  undoEnrichmentSuggestion: vi.fn(),
}));

const { EnrichmentSuggestionsPanel } = await import("./EnrichmentSuggestionsPanel.js");

function sugestao(overrides: Partial<EnrichmentSuggestionDto>): EnrichmentSuggestionDto {
  return {
    id: "s1",
    field: "deadline",
    value: "2027-01-19",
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

/** CRM-VIDEO1 D2 — o prazo de entrega aparece como 19/01/2027, nunca 2027-01-19. */
describe("EnrichmentSuggestionsPanel: datas em pt-BR", () => {
  it("prazo de entrega sugerido e atual saem em dd/mm/aaaa", async () => {
    listMock.mockResolvedValue({
      canDecide: true,
      suggestions: [sugestao({ value: "2027-01-19", currentValue: "2026-12-31" })],
    });
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await waitFor(() => expect(screen.getByText("19/01/2027")).toBeInTheDocument());
    expect(screen.getByText("31/12/2026")).toBeInTheDocument();
    expect(screen.queryByText("2027-01-19")).not.toBeInTheDocument();
  });

  it("texto livre que não é data passa como veio", async () => {
    listMock.mockResolvedValue({
      canDecide: true,
      suggestions: [sugestao({ value: "30 dias corridos" })],
    });
    render(<EnrichmentSuggestionsPanel opportunityId="opp-1" />);
    await waitFor(() => expect(screen.getByText("30 dias corridos")).toBeInTheDocument());
  });
});
