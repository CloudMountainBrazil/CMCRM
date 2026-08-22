import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LineChart, MetricLineChart } from "./LineChart";

describe("LineChart", () => {
  it("não renderiza nada sem dado", () => {
    const { container } = render(
      <LineChart data={[]} series={[{ key: "value", label: "Valor" }]} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("não renderiza nada sem série", () => {
    const { container } = render(
      <LineChart data={[{ category: "2026-01", value: 1 }]} series={[]} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renderiza uma linha por série", () => {
    const { container } = render(
      <LineChart
        data={[
          { category: "2026-01", win_rate: 38 },
          { category: "2026-02", win_rate: 45 },
        ]}
        series={[{ key: "win_rate", label: "Win rate" }]}
        animate={false}
      />,
    );
    expect(container.querySelectorAll(".recharts-line")).toHaveLength(1);
  });

  /*
   * O elo entre a constante e o gráfico. `SERIES_COLOR_ORDER` pode estar certa e o componente
   * continuar pintando por posição — foi exatamente esse o estado anterior, com a sequência
   * escrita à mão em quatro lugares. Aqui a asserção é sobre o que sai no DOM.
   */
  it("pinta as duas primeiras séries com --chart-1 e --chart-4, nunca o par azul/roxo", () => {
    const { container } = render(
      <LineChart
        /* DOIS pontos: com um só o recharts monta o grupo da linha mas não desenha a curva,
           e é no `path` da curva que o `stroke` vive. */
        data={[
          { category: "T1", a: 10, b: 20 },
          { category: "T2", a: 14, b: 18 },
        ]}
        series={[
          { key: "a", label: "Primeira" },
          { key: "b", label: "Segunda" },
        ]}
        animate={false}
      />,
    );
    const cores = [...container.querySelectorAll(".recharts-line-curve")].map((no) =>
      no.getAttribute("stroke"),
    );
    expect(cores).toEqual(["var(--chart-1)", "var(--chart-4)"]);
  });

  it("respeita a cor explícita da série, quando a tela passa uma", () => {
    const { container } = render(
      <LineChart
        data={[
          { category: "T1", a: 10 },
          { category: "T2", a: 14 },
        ]}
        series={[{ key: "a", label: "Primeira", color: "var(--chart-3)" }]}
        animate={false}
      />,
    );
    expect(container.querySelector(".recharts-line-curve")?.getAttribute("stroke")).toBe(
      "var(--chart-3)",
    );
  });

  it("renderiza legenda e uma linha por série quando há mais de uma (comparativo)", () => {
    const { container, getByText } = render(
      <LineChart
        data={[{ category: "T1", ano_atual: 41, ano_anterior: 35 }]}
        series={[
          { key: "ano_atual", label: "2026" },
          { key: "ano_anterior", label: "2025" },
        ]}
        animate={false}
      />,
    );
    expect(container.querySelectorAll(".recharts-line")).toHaveLength(2);
    expect(container.querySelector(".recharts-legend-wrapper")).toBeTruthy();
    expect(getByText("2026")).toBeTruthy();
    expect(getByText("2025")).toBeTruthy();
  });
});

describe("MetricLineChart", () => {
  it("converte series alinhando por categoria (x)", () => {
    const { container } = render(
      <MetricLineChart
        series={[
          {
            key: "win_rate",
            label: "Win rate",
            points: [
              { x: "2026-01", y: 38 },
              { x: "2026-02", y: 45 },
            ],
          },
        ]}
        animate={false}
      />,
    );
    expect(container.querySelectorAll(".recharts-line")).toHaveLength(1);
  });

  it("não renderiza nada sem série", () => {
    const { container } = render(<MetricLineChart series={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
