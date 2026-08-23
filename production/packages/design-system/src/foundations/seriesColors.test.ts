import { describe, expect, it } from "vitest";
import { SERIES_COLOR_ORDER, corDaSerie } from "./seriesColors";

/**
 * A regra desta fase é uma ORDEM, e ordem não se prova olhando um gráfico bonito: ela volta a
 * ser `1,2,3…` com um `map((_, i) => i + 1)` bem-intencionado, e o defeito reaparece calado —
 * duas séries indistinguíveis, sem teste vermelho e sem erro de tipo. Estes casos existem para
 * isso, e o segundo é o que realmente importa: ele afirma o DEFEITO, não a lista.
 */
describe("SERIES_COLOR_ORDER", () => {
  it("consome a paleta na ordem 1 → 4 → 5 → 2 → 6 → 3", () => {
    expect([...SERIES_COLOR_ORDER]).toEqual([
      "var(--chart-1)",
      "var(--chart-4)",
      "var(--chart-5)",
      "var(--chart-2)",
      "var(--chart-6)",
      "var(--chart-3)",
    ]);
  });

  it("não põe --chart-1 e --chart-2 lado a lado (ΔE 2,0 para deuteranopia)", () => {
    for (let i = 0; i < SERIES_COLOR_ORDER.length; i += 1) {
      const par = [corDaSerie(i), corDaSerie(i + 1)];
      expect(par).not.toEqual(["var(--chart-1)", "var(--chart-2)"]);
      expect(par).not.toEqual(["var(--chart-2)", "var(--chart-1)"]);
    }
  });

  it("usa toda a paleta, sem repetir nenhuma cor antes da sexta série", () => {
    expect(new Set(SERIES_COLOR_ORDER).size).toBe(6);
  });

  it("dá a volta na paleta a partir da sétima série", () => {
    expect(corDaSerie(6)).toBe(corDaSerie(0));
    expect(corDaSerie(7)).toBe(corDaSerie(1));
  });
});
