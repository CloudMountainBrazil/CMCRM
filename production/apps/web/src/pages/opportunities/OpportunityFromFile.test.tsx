import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../../api/opportunity-drafts.js";
import { DraftSummary, OpportunityFromFile } from "./OpportunityFromFile.js";

const rascunho: api.OpportunityDraft = {
  id: "d1",
  fileName: "edital.pdf",
  checksumSha256: "a".repeat(64),
  createdAt: "2026-12-30T12:00:00.000Z",
  status: "processado",
  state: "revisao",
  fields: {
    value: 10,
    evidence: { value: "Valor total R$ 10,00" },
    locations: { value: "Página 1" },
  },
  note: "Leitura com baixa confiança: o texto pode estar errado.",
  matchedCompany: null,
};

afterEach(() => vi.restoreAllMocks());

describe("oportunidade a partir de arquivo", () => {
  it("baixa confiança aparece como alerta, com o trecho e a página", () => {
    render(<DraftSummary draft={rascunho} />);
    expect(screen.getByRole("alert")).toHaveTextContent("baixa confiança");
    expect(screen.getByText("Página 1")).toBeInTheDocument();
  });

  it("antes do antivírus não há como revisar nem baixar", async () => {
    vi.spyOn(api, "listDrafts").mockResolvedValue([
      { ...rascunho, status: "processando", state: "analisando", fields: null, note: null },
    ]);
    const onReview = vi.fn();
    render(<OpportunityFromFile onReview={onReview} onBack={() => undefined} />);
    await waitFor(() => expect(screen.getByText("Em análise")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Baixar|Revisar/ })).not.toBeInTheDocument();
    expect(onReview).not.toHaveBeenCalled();
  });

  it("retomar um rascunho pronto não cria nada: só abre a revisão", async () => {
    vi.spyOn(api, "listDrafts").mockResolvedValue([rascunho]);
    const confirmar = vi.spyOn(api, "confirmDraft");
    const onReview = vi.fn();
    render(<OpportunityFromFile onReview={onReview} onBack={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar dados/ }));
    expect(onReview).toHaveBeenCalledWith(rascunho);
    expect(confirmar).not.toHaveBeenCalled();
  });
});
