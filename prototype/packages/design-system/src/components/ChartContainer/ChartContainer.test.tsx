import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Bar, BarChart } from "recharts";
import { ChartContainer, type ChartConfig } from "./ChartContainer";

const config = {
  oportunidades: { label: "Oportunidades", color: "var(--chart-1)" },
} satisfies ChartConfig;

describe("ChartContainer", () => {
  it("renderiza o wrapper com data-chart e injeta --color-<key> a partir do config", () => {
    const { container } = render(
      <ChartContainer config={config} id="teste">
        <BarChart data={[{ x: 1 }]}>
          <Bar dataKey="x" />
        </BarChart>
      </ChartContainer>,
    );

    const chartDiv = container.querySelector('[data-slot="chart"]');
    expect(chartDiv).toBeTruthy();
    expect(chartDiv?.getAttribute("data-chart")).toBe("chart-teste");

    const style = container.querySelector("style");
    expect(style?.innerHTML).toContain("--color-oportunidades: var(--chart-1);");
  });

  it("não injeta <style> quando nenhuma série do config define cor", () => {
    const { container } = render(
      <ChartContainer config={{ semCor: { label: "Sem cor" } }} id="sem-cor">
        <BarChart data={[{ x: 1 }]}>
          <Bar dataKey="x" />
        </BarChart>
      </ChartContainer>,
    );

    expect(container.querySelector("style")).toBeNull();
  });
});
