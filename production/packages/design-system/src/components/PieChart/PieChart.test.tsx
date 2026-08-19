import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { DistributionPieChart, PieChart } from "./PieChart";

const slices = [
  { key: "a", label: "Estágio A", value: 100 },
  { key: "b", label: "Estágio B", value: 60 },
  { key: "c", label: "Estágio C", value: 20 },
];

/** Extrai os raios (rx dos comandos `A`) de um `d` de <path> de setor recharts. */
function arcRadii(d: string): number[] {
  return [...d.matchAll(/A\s*([\d.]+),([\d.]+)/g)].map((m) => Number(m[1]));
}

describe("PieChart", () => {
  it("não renderiza nada sem fatias", () => {
    const { container } = render(<PieChart data={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("não renderiza nada quando o total é zero", () => {
    const { container } = render(<PieChart data={[{ key: "a", label: "A", value: 0 }]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renderiza um setor por fatia, com legenda e rótulo de percentual", () => {
    // animate=false: jsdom não roda a animação de montagem do recharts (o <path> real do
    // setor só existe depois que a animação "completa" um frame, o que nunca acontece em
    // jsdom) — achado real desta fase, mesmo padrão de qualquer teste de <Pie> do recharts.
    const { container, getByText } = render(<PieChart data={slices} animate={false} />);
    // Mecânica real do componente original (não é uma pizza comum): cada fatia é um <Pie>
    // independente -> 1 setor <path> renderizado por fatia.
    expect(container.querySelectorAll(".recharts-sector")).toHaveLength(slices.length);
    expect(getByText("Estágio A")).toBeTruthy();
    expect(getByText("Estágio C")).toBeTruthy();
    // C = 20 / (100+60+20) = 11.11...% arredondado.
    expect(getByText("11%")).toBeTruthy();
  });

  it("preserva a mecânica real: raio externo cresce com o valor (menor->maior), raio interno é fixo para todas as fatias", () => {
    // cornerRadius=0 aqui de propósito: com cantos arredondados o recharts insere arcos extras
    // de raio pequeno (o próprio cornerRadius) no `d`, o que quebraria a leitura de raio
    // interno/externo por min/max usada abaixo. O padrão real do componente (cornerRadius=4,
    // ver Storybook) é coberto visualmente pela validação de screenshot desta fase, não por
    // este teste geométrico.
    const { container } = render(
      <PieChart
        data={slices}
        innerRadius={30}
        baseRadius={50}
        sizeIncrement={10}
        cornerRadius={0}
        animate={false}
      />,
    );
    const sectors = Array.from(container.querySelectorAll(".recharts-sector"));
    expect(sectors).toHaveLength(3);

    const radiiPerSector = sectors.map((el) => arcRadii(el.getAttribute("d") ?? ""));
    const outerRadii = radiiPerSector.map((r) => Math.max(...r));
    const innerRadii = radiiPerSector.map((r) => Math.min(...r));

    // Dado renderizado do menor pro maior valor (C=20, B=60, A=100 -> ordem de renderização
    // C,B,A) — o raio externo deve crescer estritamente nessa mesma ordem.
    expect(outerRadii[0]).toBeLessThan(outerRadii[1]!);
    expect(outerRadii[1]).toBeLessThan(outerRadii[2]!);
    expect(outerRadii[0]).toBe(50); // baseRadius, fatia de menor valor (índice 0 na ordem crescente)
    expect(outerRadii[2]).toBe(70); // baseRadius + 2*sizeIncrement, maior fatia

    // Raio interno igual pra todas as fatias (mesmo innerRadius fixo, diferente de uma pizza comum).
    expect(innerRadii[0]).toBeCloseTo(innerRadii[1]!, 5);
    expect(innerRadii[1]).toBeCloseTo(innerRadii[2]!, 5);
    expect(innerRadii[0]).toBeCloseTo(30, 5);
  });
});

describe("DistributionPieChart", () => {
  it("não renderiza nada sem fatias", () => {
    const { container } = render(<DistributionPieChart slices={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("atribui cores do ciclo --chart-1..6 (config injetado no <style> do ChartContainer)", () => {
    const { container } = render(<DistributionPieChart slices={slices} animate={false} />);
    expect(container.querySelectorAll(".recharts-sector")).toHaveLength(slices.length);
    const style = container.querySelector("style");
    expect(style?.innerHTML).toContain("--color-a: var(--chart-1);");
    expect(style?.innerHTML).toContain("--color-b: var(--chart-2);");
    expect(style?.innerHTML).toContain("--color-c: var(--chart-3);");
  });
});
