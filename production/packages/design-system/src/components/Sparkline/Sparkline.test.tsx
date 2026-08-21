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
