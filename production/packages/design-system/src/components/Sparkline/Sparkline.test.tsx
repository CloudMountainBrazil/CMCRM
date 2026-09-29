import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MeterTile, Sparkline, StatTile } from "./Sparkline";

describe("Sparkline", () => {
  it("renderiza uma polyline com um ponto por valor", () => {
    const { container } = render(<Sparkline points={[1, 5, 3, 8]} />);
    const polylines = container.querySelectorAll("polyline");
    expect(polylines).toHaveLength(2);
    expect(polylines[0]!.getAttribute("points")?.split(" ")).toHaveLength(4);
  });

  /**
   * doc 21 Fase 2 — o trecho em destaque é o SUFIXO da mesma curva, não uma segunda curva.
   *
   * A versão anterior normalizava os três últimos valores por conta própria, o que lhes dava
   * min/max e largura próprios: a linha de destaque saía noutra escala e ocupando o gráfico
   * inteiro, e o cartão exibia duas curvas divergentes como se comparasse duas séries.
   */
  it("a linha de destaque são as ÚLTIMAS coordenadas da própria série", () => {
    const { container } = render(<Sparkline points={[10, 20, 30, 40, 50, 60, 70]} />);
    const [todas, destaque] = container.querySelectorAll("polyline");
    const coordsTodas = todas!.getAttribute("points")!.split(" ");
    const coordsDestaque = destaque!.getAttribute("points")!.split(" ");
    expect(coordsTodas).toHaveLength(7);
    expect(coordsDestaque).toHaveLength(3);
    expect(coordsDestaque).toEqual(coordsTodas.slice(-3));
  });

  /** O ponto final fica exatamente sobre a ponta da linha, não numa escala paralela. */
  it("o marcador do valor atual coincide com a última coordenada", () => {
    const { container } = render(<Sparkline points={[4, 9, 2, 7]} />);
    const todas = container.querySelector("polyline")!.getAttribute("points")!.split(" ");
    const [x, y] = todas.at(-1)!.split(",").map(Number);
    const circle = container.querySelector("circle")!;
    // Comparação NUMÉRICA: a polyline escreve "64.0" (toFixed) e o atributo do círculo sai
    // "64" — mesma posição, formatação diferente, e é a posição que importa.
    expect(Number(circle.getAttribute("cx"))).toBe(x);
    expect(Number(circle.getAttribute("cy"))).toBe(y);
  });

  it("dois pontos ainda produzem as duas linhas, sem coordenada inventada", () => {
    const { container } = render(<Sparkline points={[3, 9]} />);
    const [todas, destaque] = container.querySelectorAll("polyline");
    expect(todas!.getAttribute("points")!.split(" ")).toHaveLength(2);
    expect(destaque!.getAttribute("points")!.split(" ")).toHaveLength(2);
  });

  /**
   * Serie constante (inclusive todo-zero) nao desenha linha nenhuma: `max === min` fazia
   * `range` colapsar para 0 e o fallback antigo (`|| 1`) nivelava todo ponto em y=20, uma
   * linha reta de ponta a ponta que o olho le como cartao cheio sem informacao por tras.
   */
  it("serie constante (mesmo valor repetido) nao desenha linha nem marcador", () => {
    const { container } = render(<Sparkline points={[0, 0, 0, 0, 0, 0, 0]} />);
    expect(container.querySelectorAll("polyline")).toHaveLength(0);
    expect(container.querySelector("circle")).toBeNull();
    // o container do svg continua presente e do mesmo tamanho, so sem tracado dentro dele.
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("serie vazia nao desenha linha nem o marcador de fallback no meio do cartao", () => {
    const { container } = render(<Sparkline points={[]} />);
    expect(container.querySelectorAll("polyline")).toHaveLength(0);
    expect(container.querySelector("circle")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("serie com variacao real continua desenhando a linha normalmente", () => {
    const { container } = render(<Sparkline points={[10, 15, 8, 20, 12]} />);
    expect(container.querySelectorAll("polyline")).toHaveLength(2);
    expect(container.querySelector("circle")).not.toBeNull();
  });
});

describe("StatTile", () => {
  it("mostra rótulo, valor e delta com a cor de tendência correta", () => {
    render(
      <StatTile
        label="Pipeline"
        value="R$ 1,48M"
        delta={{ text: "▲ 12%", trend: "positivo" }}
        sparklinePoints={[1, 2, 3]}
      />,
    );
    expect(screen.getByText("Pipeline")).toBeTruthy();
    expect(screen.getByText("R$ 1,48M")).toBeTruthy();
    expect(screen.getByText("▲ 12%").className).toContain("text-success");
  });
});

describe("MeterTile", () => {
  it("limita a barra de progresso entre 0 e 100%", () => {
    render(<MeterTile label="Cobertura" valueLabel="120%" pct={120} caption="17 de 25" />);
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("100");
  });
});
