import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DemandaDto } from "../../api/presales.js";
import { ListaDeDemandas } from "./PresalesPanel.js";

afterEach(cleanup);
const demandas = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `d${i}`, sequence: i + 1 }) as DemandaDto);
const cartao = (d: DemandaDto) => <p key={d.id}>Demanda {d.sequence}</p>;

describe("lista longa de demandas", () => {
  it("três mais novas à vista, o resto recolhido", () => {
    const { container } = render(<ListaDeDemandas demandas={demandas(7)} cartao={cartao} />);
    expect(screen.getByText("Demandas anteriores (4)")).toBeTruthy();
    const recolhidas = container.querySelector("details")!;
    expect(recolhidas.open).toBe(false);
    expect(recolhidas.textContent).not.toContain("Demanda 7");
    expect(recolhidas.textContent).toContain("Demanda 4");
  });

  it("até três não recolhe nada", () => {
    const { container } = render(<ListaDeDemandas demandas={demandas(3)} cartao={cartao} />);
    expect(container.querySelector("details")).toBeNull();
  });
});
