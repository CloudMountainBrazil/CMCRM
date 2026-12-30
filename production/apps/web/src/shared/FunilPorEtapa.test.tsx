import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FunilPorEtapa, type EtapaDoFunil } from "./FunilPorEtapa.js";

const etapas: EtapaDoFunil[] = [
  {
    stageId: "s1",
    key: "a",
    label: "Qualificação",
    count: 1,
    value: 300,
    valueByCurrency: { BRL: 300, USD: 50 },
  },
  {
    stageId: "s2",
    key: "b",
    label: "Proposta",
    count: 4,
    value: 100,
    valueByCurrency: { BRL: 100 },
  },
];

const largura = (nome: RegExp) =>
  screen.getByRole("button", { name: nome }).querySelector<HTMLElement>("span[aria-hidden] > span")!
    .style.width;

describe("FunilPorEtapa (R4-3-010)", () => {
  it("a maior etapa na medida escolhida ocupa 100%", () => {
    render(<FunilPorEtapa stages={etapas} onAbrir={() => undefined} />);
    expect(largura(/Qualificação/)).toBe("100%");
    fireEvent.click(screen.getByRole("button", { name: "Quantidade" }));
    expect(largura(/Proposta/)).toBe("100%");
    expect(largura(/Qualificação/)).toBe("25%");
  });

  it("não soma moedas e abre a lista com a mesma seleção", () => {
    const onAbrir = vi.fn();
    render(<FunilPorEtapa stages={etapas} onAbrir={onAbrir} filtro={{ responsavel: "u1" }} />);
    fireEvent.change(screen.getByLabelText("Moeda do funil"), { target: { value: "USD" } });
    fireEvent.click(screen.getByRole("button", { name: /Qualificação: .*50/ }));
    expect(onAbrir).toHaveBeenLastCalledWith({
      responsavel: "u1",
      view: "tabela",
      etapa: "s1",
      moeda: "USD",
    });
    fireEvent.click(screen.getByRole("button", { name: "Quantidade" }));
    fireEvent.click(screen.getByRole("button", { name: /Proposta/ }));
    expect(onAbrir).toHaveBeenLastCalledWith({ responsavel: "u1", view: "tabela", etapa: "s2" });
  });
});
