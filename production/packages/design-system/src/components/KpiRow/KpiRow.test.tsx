import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { KpiCard, KpiRow } from "./KpiRow";

describe("KpiCard", () => {
  it("renderiza rótulo e valor", () => {
    render(<KpiCard label="Receita do mês" value="R$ 540mil" />);
    expect(screen.getByText("Receita do mês")).toBeTruthy();
    expect(screen.getByText("R$ 540mil")).toBeTruthy();
  });

  /**
   * O achado literal do inventário: `48`, `52`, `58` na tela sem dizer 48 de quanto. A escala
   * fica NO cartão, ao lado do número, e não numa legenda distante.
   */
  it("mostra a escala explícita colada ao valor", () => {
    const { container } = render(<KpiCard label="Saúde da carteira" value="48" scale="de 100" />);
    const valueBlock = container.querySelector('[data-slot="kpi-card"] span + div > span');
    expect(valueBlock?.textContent).toBe("48de 100");
  });

  /**
   * A ordem é fixa por construção: rótulo, valor, variação, legenda. Se alguém inverter rótulo
   * e valor (o defeito do quarto KPI do Meu Dia), este teste quebra.
   */
  it("mantém a ordem rótulo → valor → legenda", () => {
    const { container } = render(
      <KpiCard label="Cobertura de stakeholders" value="3" scale="de 5" caption="por conta" />,
    );
    const card = container.querySelector('[data-slot="kpi-card"]')!;
    const texts = Array.from(card.children).map((child) => child.textContent);
    expect(texts[0]).toBe("Cobertura de stakeholders");
    expect(texts[1]).toContain("3");
    expect(texts[2]).toBe("por conta");
  });

  /**
   * `trend` é leitura de negócio, não sinal aritmético: num indicador em que menor é melhor,
   * uma queda é positiva e tem que sair verde.
   */
  it("colore a variação pela direção semântica, não pelo sinal do número", () => {
    render(
      <KpiCard
        label="Tempo médio de resposta"
        value="3,2 h"
        delta={{ text: "▼ 18%", trend: "positivo" }}
      />,
    );
    expect(screen.getByText("▼ 18%").className).toContain("text-success");
  });

  it("omite escala, variação, legenda e sparkline quando ausentes", () => {
    const { container } = render(<KpiCard label="Abertas" value="12" />);
    const card = container.querySelector('[data-slot="kpi-card"]')!;
    expect(card.children).toHaveLength(2);
    expect(card.querySelector("svg")).toBeNull();
  });
});

describe("KpiRow", () => {
  it("agrupa os cartões numa faixa", () => {
    const { container } = render(
      <KpiRow columns={3}>
        <KpiCard label="A" value="1" />
        <KpiCard label="B" value="2" />
        <KpiCard label="C" value="3" />
      </KpiRow>,
    );
    const row = container.querySelector('[data-slot="kpi-row"]')!;
    expect(row.querySelectorAll('[data-slot="kpi-card"]')).toHaveLength(3);
    expect(row.className).toContain("lg:grid-cols-3");
  });
});
