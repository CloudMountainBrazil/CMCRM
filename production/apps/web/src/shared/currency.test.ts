import { describe, expect, it } from "vitest";
import { formatCurrencyBRL, formatUsd } from "./currency.js";

describe("formatCurrencyBRL", () => {
  it("formata valores abaixo de mil por extenso, sem abreviação", () => {
    expect(formatCurrencyBRL(0)).toBe("R$ 0,00");
    expect(formatCurrencyBRL(999)).toBe("R$ 999,00");
  });

  it("não abrevia entre 1 mil e 10 mil — valor por extenso, com centavos (CMCRM-034)", () => {
    // Achado real: R$ 2.400,80 (proposta) virava "R$ 2mil" com o limiar antigo (1.000).
    expect(formatCurrencyBRL(1_000)).toBe("R$ 1.000,00");
    expect(formatCurrencyBRL(2_400.8)).toBe("R$ 2.400,80");
    expect(formatCurrencyBRL(9_999)).toBe("R$ 9.999,00");
  });

  it("abrevia a partir de 10 mil, com 1 casa decimal e sufixo 'mil'", () => {
    expect(formatCurrencyBRL(10_000)).toBe("R$ 10 mil");
    // Doc 18 §2 item 4: o mesmo valor (250 mil) precisa render igual em Meu Dia,
    // Oportunidades e Grupos Econômicos — as 3 telas agora importam esta única função.
    expect(formatCurrencyBRL(250_000)).toBe("R$ 250 mil");
    expect(formatCurrencyBRL(24_567)).toBe("R$ 24,6 mil");
  });

  it("abrevia valores na casa dos milhões com sufixo 'mi'", () => {
    expect(formatCurrencyBRL(1_000_000)).toBe("R$ 1 mi");
    expect(formatCurrencyBRL(1_250_000)).toBe("R$ 1,25 mi");
    expect(formatCurrencyBRL(999_999)).toBe("R$ 1 mi");
    expect(formatCurrencyBRL(999_949)).toBe("R$ 999,9 mil");
  });
});

describe("formatUsd", () => {
  it("não corta casa nenhuma do valor faturado — a tela confere a fatura", () => {
    // O ciclo real medido em 21/08/2026: US$ 0,00221 em 68 chamadas. A versão anterior
    // arredondava para "US$ 0,0022" e perdia a última casa justamente na tela que existe para
    // conferir cobrança.
    expect(formatUsd(0.00221)).toBe("US$\u00a00,00221");
    expect(formatUsd(0.844043)).toBe("US$\u00a00,844043");
  });

  it("não arredonda para duas casas acima de US$ 1 — 0,0031 de divergência é divergência", () => {
    expect(formatUsd(47.8231)).toBe("US$\u00a047,8231");
    expect(formatUsd(1234.5678)).toBe("US$\u00a01.234,5678");
  });

  it("mantém o mínimo de duas casas, para dinheiro parecer dinheiro", () => {
    expect(formatUsd(1)).toBe("US$\u00a01,00");
    expect(formatUsd(20)).toBe("US$\u00a020,00");
    expect(formatUsd(0)).toBe("US$\u00a00,00");
  });

  it("diz 'muito pouco' em vez de 'zero' quando o valor positivo arredondaria para zero", () => {
    expect(formatUsd(0.0000001)).toBe("<\u00a0US$\u00a00,000001");
  });

  it("ausência de dado vira travessão, nunca zero", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(undefined)).toBe("—");
    expect(formatUsd(Number.NaN)).toBe("—");
  });
});
