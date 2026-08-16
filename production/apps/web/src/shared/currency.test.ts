import { describe, expect, it } from "vitest";
import { formatCurrencyBRL } from "./currency.js";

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
