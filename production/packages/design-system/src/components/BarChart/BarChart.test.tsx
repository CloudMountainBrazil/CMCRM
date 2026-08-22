import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { BarChart, MetricBarChart } from "./BarChart";

describe("BarChart", () => {
  it("não renderiza nada sem dado", () => {
    const { container } = render(
      <BarChart data={[]} series={[{ key: "value", label: "Valor" }]} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("não renderiza nada sem série", () => {
    const { container } = render(<BarChart data={[{ category: "A", value: 1 }]} series={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renderiza uma barra por categoria (série única)", () => {
    const { container } = render(
      <BarChart
        data={[
          { category: "Ana", value: 62 },
          { category: "Bruno", value: 48 },
        ]}
        series={[{ key: "value", label: "Win rate" }]}
        animate={false}
      />,
    );
    expect(container.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(2);
  });

  it("renderiza legenda quando há mais de uma série", () => {
    const { container, getByText } = render(
      <BarChart
        data={[{ category: "Ana", reunioes: 12, tarefas: 20 }]}
        series={[
          { key: "reunioes", label: "Reuniões" },
          { key: "tarefas", label: "Tarefas" },
        ]}
        animate={false}
      />,
    );
    expect(container.querySelector(".recharts-legend-wrapper")).toBeTruthy();
    expect(getByText("Reuniões")).toBeTruthy();
    expect(getByText("Tarefas")).toBeTruthy();
  });
});

describe("MetricBarChart", () => {
  it("converte slices em série única", () => {
    const { container } = render(
      <MetricBarChart
        slices={[
          { key: "a", label: "A", value: 10 },
          { key: "b", label: "B", value: 20 },
        ]}
        animate={false}
      />,
    );
    expect(container.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(2);
  });

  it("converte series multi-série alinhando por categoria (x)", () => {
    const { container } = render(
      <MetricBarChart
        series={[
          {
            key: "reunioes",
            label: "Reuniões",
            points: [
              { x: "Ana", y: 12 },
              { x: "Bruno", y: 8 },
            ],
          },
          {
            key: "tarefas",
            label: "Tarefas",
            points: [
              { x: "Ana", y: 20 },
              { x: "Bruno", y: 14 },
            ],
          },
        ]}
        animate={false}
      />,
    );
    // 2 categorias x 2 séries = 4 retângulos.
    expect(container.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(4);
  });

  it("não renderiza nada sem slices nem series", () => {
    const { container } = render(<MetricBarChart />);
    expect(container.firstChild).toBeNull();
  });
});

/*
 * Mesmo elo provado em `LineChart.test.tsx`, no segundo consumidor de `SERIES_COLOR_ORDER`:
 * a barra pinta pela ordem compartilhada, não pela posição da série.
 */
describe("ordem de cor das séries", () => {
  it("pinta as duas primeiras séries com --chart-1 e --chart-4, nunca o par azul/roxo", () => {
    const { container } = render(
      <BarChart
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
    const cores = [...container.querySelectorAll(".recharts-bar")].map((no) =>
      no.querySelector("path")?.getAttribute("fill"),
    );
    expect(cores).toEqual(["var(--chart-1)", "var(--chart-4)"]);
  });
});
