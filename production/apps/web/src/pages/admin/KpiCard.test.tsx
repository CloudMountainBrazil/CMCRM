import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KpiCard } from "./ui.js";

describe("indicador em tela estreita", () => {
  it("o valor não quebra e a legenda ao lado pode descer de linha", () => {
    render(<KpiCard label="Orçamento mensal" value="US$ 100,00" scale="US$ 0,00 usados" />);
    const valor = screen.getByText("US$ 100,00");
    expect(valor.className).toContain("whitespace-nowrap");
    expect(valor).not.toContainElement(screen.getByText("US$ 0,00 usados"));
  });
});
