import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("renderiza título e descrição", () => {
    render(<EmptyState title="Nada por aqui" description="Descrição de exemplo." />);
    expect(screen.getByText("Nada por aqui")).toBeTruthy();
    expect(screen.getByText("Descrição de exemplo.")).toBeTruthy();
  });
});
