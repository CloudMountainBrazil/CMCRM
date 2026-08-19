import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { FunnelChart, PipelineFunnelChart } from "./FunnelChart";

const stages = [
  { key: "a", label: "Estágio A", value: 100 },
  { key: "b", label: "Estágio B", value: 60 },
  { key: "c", label: "Estágio C", value: 20 },
];

/*
 * jsdom não mede layout real (`getBoundingClientRect` sempre 0x0) e não implementa
 * `ResizeObserver` (ver comentário em FunnelChart.tsx) — sem um tamanho fake, o componente
 * fica preso no gate `W > 0 && H > 0` e nunca renderiza os segmentos internos, só o `<div>`
 * externo. Mesmo padrão de teste usado por qualquer componente medido via
 * ResizeObserver/getBoundingClientRect em jsdom.
 */
function stubMeasuredSize(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON() {
      return {};
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PipelineFunnelChart", () => {
  it("não renderiza nada quando não há estágios", () => {
    const { container } = render(<PipelineFunnelChart stages={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renderiza um segmento por estágio com rótulo e percentual corretos", () => {
    stubMeasuredSize(600, 260);
    const { container, getByText } = render(<PipelineFunnelChart stages={stages} />);

    expect(container.querySelectorAll("svg").length).toBeGreaterThan(0);
    expect(getByText("Estágio A")).toBeTruthy();
    expect(getByText("Estágio C")).toBeTruthy();
    // Estágio C: 20 / 100 (máximo, 1º estágio) * 100 = 20%.
    expect(getByText("20%")).toBeTruthy();
  });
});

describe("FunnelChart", () => {
  it("orientação vertical usa a proporção 1/1.8 (mesma do componente original)", () => {
    stubMeasuredSize(300, 540);
    const { container } = render(
      <FunnelChart
        orientation="vertical"
        data={stages.map((s) => ({ label: s.label, value: s.value }))}
      />,
    );
    const root = container.firstChild as HTMLElement;
    expect(root.style.aspectRatio).toBe("1 / 1.8");
  });

  it("orientação horizontal (padrão) usa a proporção 2.2/1", () => {
    stubMeasuredSize(600, 260);
    const { container } = render(
      <FunnelChart data={stages.map((s) => ({ label: s.label, value: s.value }))} />,
    );
    const root = container.firstChild as HTMLElement;
    expect(root.style.aspectRatio).toBe("2.2 / 1");
  });

  it("com todos os valores 0, não gera NaN na proporção (guarda `max || 1`)", () => {
    stubMeasuredSize(600, 260);
    const { getByText } = render(<FunnelChart data={[{ label: "Vazio", value: 0 }]} />);
    expect(getByText("0%")).toBeTruthy();
  });
});
