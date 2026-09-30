import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog } from "./Dialog";
import { Button } from "../Button/Button";

describe("Dialog", () => {
  it("mostra o conteúdo ao clicar no trigger", async () => {
    const user = userEvent.setup();
    render(
      <Dialog
        trigger={<Button>Abrir</Button>}
        title="Aprovar atualização?"
        description="Descrição de exemplo"
      >
        <p>Conteúdo do dialog</p>
      </Dialog>,
    );

    expect(screen.queryByText("Aprovar atualização?")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Abrir" }));

    expect(screen.getByRole("dialog", { name: "Aprovar atualização?" })).toBeTruthy();
    expect(screen.getByText("Conteúdo do dialog")).toBeTruthy();
  });

  it("mostra o botão de fechar (X) por padrão, fecha o diálogo e devolve o foco ao gatilho", async () => {
    const user = userEvent.setup();
    render(
      <Dialog trigger={<Button>Abrir</Button>} title="Novo grupo econômico">
        <p>Conteúdo do dialog</p>
      </Dialog>,
    );

    const gatilho = screen.getByRole("button", { name: "Abrir" });
    await user.click(gatilho);
    expect(screen.getByRole("dialog", { name: "Novo grupo econômico" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Fechar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(gatilho);
  });

  it("omite o botão de fechar quando showCloseButton é false", async () => {
    const user = userEvent.setup();
    render(
      <Dialog trigger={<Button>Abrir</Button>} title="Confirmação obrigatória" showCloseButton={false}>
        <p>Conteúdo do dialog</p>
      </Dialog>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir" }));

    expect(screen.queryByRole("button", { name: "Fechar" })).toBeNull();
  });
});
