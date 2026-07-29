import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Select } from "./Select";

const options = [
  { value: "qualificacao", label: "Qualificação" },
  { value: "negociacao", label: "Negociação" },
];

describe("Select", () => {
  it("mostra o valor selecionado no trigger", () => {
    render(<Select options={options} defaultValue="negociacao" aria-label="Etapa" />);
    expect(screen.getByRole("combobox", { name: "Etapa" }).textContent).toBe("Negociação");
  });

  it("mostra o placeholder quando não há valor selecionado", () => {
    render(<Select options={options} placeholder="Selecione a etapa" aria-label="Etapa" />);
    expect(screen.getByRole("combobox", { name: "Etapa" }).textContent).toBe("Selecione a etapa");
  });
});
