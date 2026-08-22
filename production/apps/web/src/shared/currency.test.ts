import { describe, expect, it } from "vitest";
import { formatCurrencyBRL, formatUsd } from "./currency.js";

describe("formatCurrencyBRL", () => {
  it("formata valores abaixo de mil por extenso, sem abreviação", () => {
    expect(formatCurrencyBRL(0)).toBe("R$ 0,00");
    expect(formatCurrencyBRL(999)).toBe("R$ 999,00");
  });

  it("abrevia valores na casa dos milhares com sufixo 'mil'", () => {
    expect(formatCurrencyBRL(1_000)).toBe("R$ 1mil");
    // Doc 18 §2 item 4: o mesmo valor (250 mil) precisa render igual em Meu Dia,
    // Oportunidades e Grupos Econômicos — as 3 telas agora importam esta única função.
    expect(formatCurrencyBRL(250_000)).toBe("R$ 250mil");
  });

  it("abrevia valores na casa dos milhões com sufixo 'M'", () => {
    expect(formatCurrencyBRL(1_000_000)).toBe("R$ 1M");
    expect(formatCurrencyBRL(1_250_000)).toBe("R$ 1,25M");
  });
});

describe("formatUsd", () => {
  it("mantém quatro casas abaixo de US$ 1, porque consumo de IA vive em fração de centavo", () => {
    // O ciclo real medido em 21/08/2026: US$ 0,00221 em 68 chamadas. Com a regra de duas casas
    // do formatador de reais, o ciclo inteiro apareceria como "US$ 0,00" — que na tela lê como
    // "não gastou nada".
    expect(formatUsd(0.00221)).toBe("US$ 0,0022");
    expect(formatUsd(0.845)).toBe("US$ 0,8450");
  });

  it("usa duas casas a partir de US$ 1, onde a quarta casa é ruído", () => {
    expect(formatUsd(1)).toBe("US$ 1,00");
    expect(formatUsd(1234.5678)).toBe("US$ 1.234,57");
  });

  it("diz 'muito pouco' em vez de 'zero' quando o valor positivo arredondaria para zero", () => {
    expect(formatUsd(0.00000001)).toBe("< US$ 0,0001");
    // Zero medido continua sendo zero — a distinção é entre "quase nada" e "nada".
    expect(formatUsd(0)).toBe("US$ 0,0000");
  });

  it("ausência de dado vira travessão, nunca zero", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(undefined)).toBe("—");
    expect(formatUsd(Number.NaN)).toBe("—");
  });
});
