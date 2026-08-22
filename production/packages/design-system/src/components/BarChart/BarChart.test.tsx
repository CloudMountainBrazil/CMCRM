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

/*
 * doc 21 Fase 3 — barra deitada, cor por estado e limite desenhado.
 *
 * O que estes testes protegem, além do desenho: que o caminho antigo (`orientation` omitido)
 * continua sendo o mesmo caminho de antes. Foi por isso que a orientação virou prop com padrão
 * em vez de um componente novo — e é aqui que se prova que o padrão não mudou.
 */
describe("orientação deitada (doc 21 Fase 3)", () => {
  const ESPERA = [
    { category: "Qualificação", espera: 4 },
    { category: "Proposta enviada", espera: 30 },
  ];

  it("sem `orientation`, o eixo de categoria continua sendo o X (comportamento anterior)", () => {
    const { container } = render(
      <BarChart data={ESPERA} series={[{ key: "espera", label: "Espera" }]} animate={false} />,
    );
    // No formato em pé o recharts marca o eixo de categoria como `xAxis`.
    expect(container.querySelector(".recharts-xAxis")).toBeTruthy();
    expect(container.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(2);
  });

  it("deitado, desenha uma barra por categoria", () => {
    const { container } = render(
      <BarChart
        data={ESPERA}
        orientation="barras"
        series={[{ key: "espera", label: "Espera" }]}
        animate={false}
      />,
    );
    expect(container.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(2);
  });

  /**
   * A cor é ESTADO: quem passou do limite sai em `--danger`, quem não passou em `--accent`.
   * Se a rotação categórica de `SERIES_COLOR_ORDER` vazasse para cá, a segunda barra sairia
   * em `--chart-4` e o gráfico contradiria o selo de risco ao lado.
   */
  it("`colorOf` pinta cada barra pelo estado, não pela ordem da paleta de séries", () => {
    const { container } = render(
      <BarChart
        data={ESPERA}
        orientation="barras"
        series={[{ key: "espera", label: "Espera" }]}
        colorOf={(d) => (Number(d.espera) >= 21 ? "var(--danger)" : "var(--accent)")}
        animate={false}
      />,
    );
    const cores = [...container.querySelectorAll(".recharts-bar-rectangle path")].map((no) =>
      no.getAttribute("fill"),
    );
    expect(cores).toEqual(["var(--accent)", "var(--danger)"]);
  });

  it("`threshold` desenha a linha de limite com o rótulo", () => {
    const { container, getByText } = render(
      <BarChart
        data={ESPERA}
        orientation="barras"
        series={[{ key: "espera", label: "Espera" }]}
        threshold={{ value: 21, label: "21 dias" }}
        animate={false}
      />,
    );
    expect(container.querySelector(".recharts-reference-line")).toBeTruthy();
    expect(getByText("21 dias")).toBeTruthy();
  });

  it("sem `threshold` não há linha nenhuma — o limite não é desenhado por padrão", () => {
    const { container } = render(
      <BarChart
        data={ESPERA}
        orientation="barras"
        series={[{ key: "espera", label: "Espera" }]}
        animate={false}
      />,
    );
    expect(container.querySelector(".recharts-reference-line")).toBeNull();
  });

  it("com várias séries a cor volta a ser identidade de série, e `colorOf` é ignorado", () => {
    const { container } = render(
      <BarChart
        data={[{ category: "T1", a: 10, b: 20 }]}
        series={[
          { key: "a", label: "Primeira" },
          { key: "b", label: "Segunda" },
        ]}
        colorOf={() => "var(--danger)"}
        animate={false}
      />,
    );
    const cores = [...container.querySelectorAll(".recharts-bar")].map((no) =>
      no.querySelector("path")?.getAttribute("fill"),
    );
    expect(cores).toEqual(["var(--chart-1)", "var(--chart-4)"]);
  });
});
