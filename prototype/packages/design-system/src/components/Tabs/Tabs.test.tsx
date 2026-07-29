import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tabs } from "./Tabs";

const items = [
  { value: "geral", label: "Visão geral", content: <p>Conteúdo geral</p> },
  { value: "pessoas", label: "Pessoas", content: <p>Conteúdo de pessoas</p> },
];

describe("Tabs", () => {
  it("mostra o conteúdo da primeira aba por padrão", () => {
    render(<Tabs items={items} ariaLabel="Abas de teste" />);
    expect(screen.getByText("Conteúdo geral")).toBeTruthy();
  });

  it("troca o conteúdo ao clicar em outra aba", async () => {
    const user = userEvent.setup();
    render(<Tabs items={items} ariaLabel="Abas de teste" />);
    await user.click(screen.getByRole("tab", { name: "Pessoas" }));
    expect(screen.getByText("Conteúdo de pessoas")).toBeTruthy();
  });
});
