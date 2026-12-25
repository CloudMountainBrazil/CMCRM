import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PipelineStageDto } from "../../api/pipelines.js";

const listar = vi.fn();
vi.mock("../../api/loss-reasons.js", () => ({ listLossReasons: () => listar() }));

const { MudancaDeEtapaDialog } = await import("./MudancaDeEtapaDialog.js");

const perdida = { id: "s", name: "Perdida", type: "perdida" } as PipelineStageDto;

function abrir(onChange = vi.fn()) {
  render(
    <MudancaDeEtapaDialog
      oportunidade="Negócio"
      etapa={perdida}
      dados={{ nextAction: "", expectedCloseDate: "2026-12-24", outcomeReason: "" }}
      erro={null}
      enviando={false}
      tentou={false}
      onChange={onChange}
      onCancelar={vi.fn()}
      onSalvar={vi.fn()}
    />,
  );
  return onChange;
}

describe("motivo da perda na janela de etapa (24/12/2026)", () => {
  it("com motivos cadastrados, é uma lista e Outro pede explicação", async () => {
    listar.mockResolvedValue([
      { id: "1", label: "Preço" },
      { id: "2", label: "Outro" },
    ]);
    const user = userEvent.setup();
    const onChange = abrir();
    const lista = await screen.findByRole("combobox", { name: "Motivo da perda" });
    // jsdom não tem captura de ponteiro nem rolagem, que o Radix chama ao abrir a lista.
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.scrollIntoView = () => {};
    lista.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("option", { name: "Outro" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ outcomeReason: "" }));
    await user.type(screen.getByLabelText("Explicação"), "fusão");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcomeReason: "Outro: fusão" }),
    );
  });

  it("sem nenhum cadastrado, segue texto livre", async () => {
    listar.mockResolvedValue([]);
    abrir();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Motivo da perda" })).toBeTruthy(),
    );
  });
});
