import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Badge, Priority } from "./Badge";

describe("Badge", () => {
  it("renderiza o texto e a variante de cor semântica", () => {
    render(<Badge variant="danger">Risco</Badge>);
    expect(screen.getByText("Risco").className).toContain("text-danger");
  });
});

describe("Priority", () => {
  it("traduz o nível para o rótulo em português", () => {
    render(<Priority level="media" />);
    expect(screen.getByText("Média")).toBeTruthy();
  });
});
