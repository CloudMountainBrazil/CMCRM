import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ContactHeatmap } from "./ContactHeatmap";

function celulas(container: HTMLElement) {
  return [...container.querySelectorAll('[data-testid="contact-heatmap-cell"]')];
}

describe("ContactHeatmap", () => {
  it("desenha a semana inteira: 7 dias x 24 horas", () => {
    const { container } = render(<ContactHeatmap cells={[]} />);
    expect(celulas(container)).toHaveLength(7 * 24);
  });

  /**
   * Escala vazia — o caso que divide por zero se o degrau for calculado sem guarda, e o caso em
   * que uma legenda de rampa mentiria: não há "mais" nem "menos" onde não há dado nenhum.
   */
  it("sem nenhuma resposta, toda célula é o degrau zero e não há legenda de escala", () => {
    const { container } = render(<ContactHeatmap cells={[]} />);
    const todas = celulas(container);
    expect(todas.every((c) => c.getAttribute("data-degrau") === "0")).toBe(true);
    expect(screen.queryByTestId("contact-heatmap-legend")).toBeNull();
    expect(screen.getByText(/Nenhuma resposta recebida ainda/)).toBeTruthy();
  });

  /**
   * Escala de um valor só — todas as células cheias empatadas. A rampa de cinco degraus
   * insinuaria variação onde não existe, então a legenda colapsa para um degrau.
   */
  it("com um valor só, a legenda é de um degrau e diz qual é", () => {
    render(
      <ContactHeatmap
        cells={[
          { weekday: 1, hour: 9, count: 2 },
          { weekday: 3, hour: 15, count: 2 },
        ]}
      />,
    );
    expect(screen.getAllByTestId("contact-heatmap-legend-step")).toHaveLength(1);
    expect(screen.getByText(/Todas as horas com 2/)).toBeTruthy();
    expect(screen.getByText(/4 respostas recebidas/)).toBeTruthy();
  });

  it("com valores diferentes, a legenda mostra a rampa completa e o maior valor", () => {
    render(
      <ContactHeatmap
        cells={[
          { weekday: 1, hour: 9, count: 1 },
          { weekday: 2, hour: 10, count: 8 },
        ]}
      />,
    );
    expect(screen.getAllByTestId("contact-heatmap-legend-step")).toHaveLength(5);
    expect(screen.getByText(/\(8\)/)).toBeTruthy();
  });

  it("o degrau é relativo ao maior valor da própria grade", () => {
    const { container } = render(
      <ContactHeatmap
        cells={[
          { weekday: 0, hour: 0, count: 10 },
          { weekday: 0, hour: 1, count: 5 },
          { weekday: 0, hour: 2, count: 1 },
        ]}
      />,
    );
    const porChave = new Map(
      celulas(container).map((c) => [c.getAttribute("data-count"), c.getAttribute("data-degrau")]),
    );
    expect(porChave.get("10")).toBe("5");
    expect(porChave.get("5")).toBe("3");
    // Qualquer contagem > 0 fica pelo menos no degrau 1: nunca se confunde com o zero.
    expect(porChave.get("1")).toBe("1");
    expect(porChave.get("0")).toBe("0");
  });

  it("a contagem exata é texto acessível, não só cor", () => {
    render(<ContactHeatmap cells={[{ weekday: 2, hour: 14, count: 3 }]} />);
    expect(screen.getByText("Terça, 14h: 3 respostas")).toBeTruthy();
    // Singular e plural não podem sair errados num rótulo lido em voz alta.
    expect(screen.getByText("Terça, 15h: 0 respostas")).toBeTruthy();
  });

  it("o fuso aparece no rodapé — a hora sem fuso é um número sem significado", () => {
    render(
      <ContactHeatmap cells={[{ weekday: 2, hour: 14, count: 3 }]} timezone="America/Sao_Paulo" />,
    );
    expect(screen.getByText("America/Sao_Paulo")).toBeTruthy();
  });

  it("células repetidas da mesma hora somam em vez de a última vencer", () => {
    const { container } = render(
      <ContactHeatmap
        cells={[
          { weekday: 4, hour: 11, count: 2 },
          { weekday: 4, hour: 11, count: 3 },
        ]}
      />,
    );
    const alvo = celulas(container).find((c) => c.getAttribute("data-count") !== "0");
    expect(alvo?.getAttribute("data-count")).toBe("5");
  });
});
