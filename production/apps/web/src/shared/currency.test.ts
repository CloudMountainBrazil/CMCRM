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
  it("não corta casa nenhuma do valor faturado — a tela confere a fatura", () => {
    // O ciclo real medido em 21/08/2026: US$ 0,00221 em 68 chamadas. A versão anterior
    // arredondava para "US$ 0,0022" e perdia a última casa justamente na tela que existe para
    // conferir cobrança.
    expect(formatUsd(0.00221)).toBe("US$ 0,00221");
    expect(formatUsd(0.844043)).toBe("US$ 0,844043");
  });

  it("não arredonda para duas casas acima de US$ 1 — 0,0031 de divergência é divergência", () => {
    expect(formatUsd(47.8231)).toBe("US$ 47,8231");
    expect(formatUsd(1234.5678)).toBe("US$ 1.234,5678");
  });

  it("mantém o mínimo de duas casas, para dinheiro parecer dinheiro", () => {
    expect(formatUsd(1)).toBe("US$ 1,00");
    expect(formatUsd(20)).toBe("US$ 20,00");
    expect(formatUsd(0)).toBe("US$ 0,00");
  });

  it("diz 'muito pouco' em vez de 'zero' quando o valor positivo arredondaria para zero", () => {
    expect(formatUsd(0.0000001)).toBe("< US$ 0,000001");
  });

  it("ausência de dado vira travessão, nunca zero", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(undefined)).toBe("—");
    expect(formatUsd(Number.NaN)).toBe("—");
  });
});
