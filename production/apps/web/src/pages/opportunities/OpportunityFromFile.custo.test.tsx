import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as ai from "../../api/ai.js";
import * as api from "../../api/opportunity-drafts.js";
import { OpportunityFromFile } from "./OpportunityFromFile.js";

afterEach(() => vi.restoreAllMocks());

const abrir = () => {
  vi.spyOn(api, "listDrafts").mockResolvedValue([]);
  render(<OpportunityFromFile onReview={vi.fn()} onBack={() => undefined} />);
};

describe("R2-08/R2-09: a leitura paga do arquivo mostra o custo antes", () => {
  it("o custo máximo aparece antes do envio", async () => {
    const custo = vi.spyOn(ai, "getCustoDeIa").mockResolvedValue({
      disponivel: true,
      mensagem: "Usa IA e pode custar até US$ 0,50.",
      maximoUsd: 0.5,
      maximoBrl: null,
    });
    abrir();
    expect(await screen.findByText(/pode custar até US\$ 0,50/)).toBeInTheDocument();
    expect(custo).toHaveBeenCalledWith("documento");
    expect(screen.getByLabelText("Arquivo da oportunidade")).toBeEnabled();
  });

  it("sem teto a leitura não é oferecida, nem arrastando o arquivo", async () => {
    vi.spyOn(ai, "getCustoDeIa").mockRejectedValue(new Error("fora"));
    const enviar = vi.spyOn(api, "startDraft");
    abrir();
    await waitFor(() => expect(screen.getByLabelText("Arquivo da oportunidade")).toBeDisabled());
    fireEvent.drop(screen.getByText("Escolher ou arrastar um arquivo").closest("label")!, {
      dataTransfer: { files: [new File(["x"], "a.pdf")] },
    });
    expect(enviar).not.toHaveBeenCalled();
  });
});
