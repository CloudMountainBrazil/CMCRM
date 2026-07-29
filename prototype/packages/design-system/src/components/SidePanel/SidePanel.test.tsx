import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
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
