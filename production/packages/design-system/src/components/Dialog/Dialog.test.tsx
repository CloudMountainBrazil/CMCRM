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
});
