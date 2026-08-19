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
