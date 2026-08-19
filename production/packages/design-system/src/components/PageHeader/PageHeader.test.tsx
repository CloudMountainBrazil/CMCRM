import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageHeader } from "./PageHeader";

describe("PageHeader", () => {
  it("renderiza o título como o h1 da página", () => {
    render(<PageHeader title="Tarefas" />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Tarefas");
  });

  it("renderiza contexto, subtítulo e ações quando fornecidos", () => {
    render(
      <PageHeader
        eyebrow="Empresa"
        title="CloudMountain"
        subtitle="12 registros"
        actions={<button>Nova</button>}
      />,
    );
    expect(screen.getByText("Empresa")).toBeTruthy();
    expect(screen.getByText("12 registros")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nova" })).toBeTruthy();
  });

  it("omite contexto, subtítulo e ações quando ausentes — sem nó vazio na árvore", () => {
    const { container } = render(<PageHeader title="Pessoas" />);
    // header > div > h1 e nada mais.
    const header = container.querySelector("header");
    expect(header?.children.length).toBe(1);
    expect(header?.firstElementChild?.children.length).toBe(1);
  });
});
