import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidePanel } from "./SidePanel";

describe("SidePanel", () => {
  it("renderiza cabeçalho, seções e ações", () => {
    render(
      <SidePanel>
        <SidePanel.Header title="Atlas Engenharia" subtitle="Cliente estratégico" />
        <SidePanel.Section>
          <SidePanel.KeyValue label="Responsável" value="Álvaro Sakae" />
        </SidePanel.Section>
        <SidePanel.Actions>
          <button type="button">Criar tarefa</button>
        </SidePanel.Actions>
      </SidePanel>,
    );

    expect(screen.getByText("Atlas Engenharia")).toBeTruthy();
    expect(screen.getByText("Cliente estratégico")).toBeTruthy();
    expect(screen.getByText("Responsável")).toBeTruthy();
    expect(screen.getByText("Álvaro Sakae")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Criar tarefa" })).toBeTruthy();
  });
});

describe("SidePanel.Overlay", () => {
  it("não renderiza conteúdo quando fechado e aparece quando aberto", () => {
    const { rerender } = render(
      <SidePanel.Overlay open={false} onOpenChange={vi.fn()} title="Atlas Engenharia">
        <SidePanel.Section>
          <SidePanel.KeyValue label="Responsável" value="Álvaro Sakae" />
        </SidePanel.Section>
      </SidePanel.Overlay>,
    );

    expect(screen.queryByText("Atlas Engenharia")).toBeNull();

    rerender(
      <SidePanel.Overlay open onOpenChange={vi.fn()} title="Atlas Engenharia">
        <SidePanel.Section>
          <SidePanel.KeyValue label="Responsável" value="Álvaro Sakae" />
        </SidePanel.Section>
      </SidePanel.Overlay>,
    );

    expect(screen.getByRole("dialog", { name: "Atlas Engenharia" })).toBeTruthy();
    expect(screen.getByText("Responsável")).toBeTruthy();
  });

  it("fecha ao clicar no botão de fechar", async () => {
    const user = userEvent.setup();

    function Wrapper() {
      const [open, setOpen] = useState(true);
      return (
        <SidePanel.Overlay open={open} onOpenChange={setOpen} title="Atlas Engenharia">
          <SidePanel.Section>
            <SidePanel.KeyValue label="Responsável" value="Álvaro Sakae" />
          </SidePanel.Section>
        </SidePanel.Overlay>
      );
    }

    render(<Wrapper />);
    expect(screen.getByRole("dialog", { name: "Atlas Engenharia" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Fechar painel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("aciona linha de uma tabela para abrir o painel disparado por linha", async () => {
    const user = userEvent.setup();

    function RowTriggeredPanel() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <table>
            <thead>
              <tr>
                <th scope="col">Linha</th>
              </tr>
            </thead>
            <tbody>
              <tr
                tabIndex={0}
                role="button"
                aria-label="Abrir detalhes da linha 1"
                onClick={() => setOpen(true)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") setOpen(true);
                }}
              >
                <td>Atlas Engenharia</td>
              </tr>
            </tbody>
          </table>
          <SidePanel.Overlay open={open} onOpenChange={setOpen} title="Atlas Engenharia">
            <SidePanel.Section>
              <SidePanel.KeyValue label="Responsável" value="Álvaro Sakae" />
            </SidePanel.Section>
          </SidePanel.Overlay>
        </>
      );
    }

    render(<RowTriggeredPanel />);
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Abrir detalhes da linha 1" }));

    expect(screen.getByRole("dialog", { name: "Atlas Engenharia" })).toBeTruthy();
  });
});
