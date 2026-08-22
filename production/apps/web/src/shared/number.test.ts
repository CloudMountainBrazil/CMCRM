import { describe, expect, it } from "vitest";
import {
  formatCompactNumber,
  formatDeltaPct,
  formatDeltaPts,
  formatCount,
  formatFileSize,
  formatPercentFromPoints,
  formatPercentFromRatio,
  formatScore,
  formatScoreInline,
} from "./number.js";

describe("percentual", () => {
  it("converte fração para percentual", () => {
    expect(formatPercentFromRatio(0.523)).toBe("52%");
    expect(formatPercentFromRatio(1)).toBe("100%");
    expect(formatPercentFromRatio(0)).toBe("0%");
  });

  it("formata pontos percentuais sem converter", () => {
    expect(formatPercentFromPoints(52.4)).toBe("52%");
    expect(formatPercentFromPoints(100)).toBe("100%");
  });

  /**
   * A razão de existirem duas funções com a unidade no nome: o MESMO argumento produz
   * resultados 100× diferentes, e os dois parecem plausíveis numa revisão de código.
   */
  it("fração e pontos percentuais divergem por 100× para a mesma entrada", () => {
    expect(formatPercentFromRatio(52)).toBe("5.200%");
    expect(formatPercentFromPoints(52)).toBe("52%");
  });

  it("respeita casas decimais pedidas", () => {
    expect(formatPercentFromRatio(0.5236, 1)).toBe("52,4%");
    expect(formatPercentFromPoints(52.36, 1)).toBe("52,4%");
  });

  it("devolve travessão para ausente ou não finito", () => {
    expect(formatPercentFromRatio(null)).toBe("—");
    expect(formatPercentFromPoints(undefined)).toBe("—");
    expect(formatPercentFromRatio(Number.NaN)).toBe("—");
    expect(formatPercentFromPoints(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("contagem e número abreviado", () => {
  it("formata contagem com separador de milhar", () => {
    expect(formatCount(1_284_930)).toBe("1.284.930");
    expect(formatCount(0)).toBe("0");
  });

  it("abrevia a partir de mil", () => {
    expect(formatCompactNumber(999)).toBe("999");
    expect(formatCompactNumber(5_400)).toBe("5,4 mil");
    expect(formatCompactNumber(1_284_930)).toBe("1,3 mi");
  });

  it("abrevia negativo pelo módulo, preservando o sinal", () => {
    expect(formatCompactNumber(-5_400)).toBe("-5,4 mil");
  });

  it("devolve travessão para ausente", () => {
    expect(formatCount(null)).toBe("—");
    expect(formatCompactNumber(undefined)).toBe("—");
  });
});

describe("score com escala explícita", () => {
  it("separa valor e escala para o KpiCard poder tipografá-los diferente", () => {
    expect(formatScore(48)).toEqual({ value: "48", scale: "de 100" });
    expect(formatScore(3, 5)).toEqual({ value: "3", scale: "de 5" });
  });

  it("junta os dois para tabela e texto corrido", () => {
    expect(formatScoreInline(48)).toBe("48 de 100");
    expect(formatScoreInline(3, 5)).toBe("3 de 5");
  });

  it("não inventa escala quando o valor é ausente", () => {
    expect(formatScore(null)).toEqual({ value: "—", scale: "" });
    expect(formatScoreInline(null)).toBe("—");
  });
});

describe("tamanho de arquivo", () => {
  it("escala de bytes a megabytes", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2_048)).toBe("2.0 KB");
    expect(formatFileSize(2_411_724)).toBe("2.3 MB");
  });

  it("devolve travessão para ausente", () => {
    expect(formatFileSize(null)).toBe("—");
  });
});

/**
 * doc 21 Fase 2 — a variação, nas duas unidades. O que estes testes seguram é o triângulo: ele
 * carrega o sinal, então o número vai em módulo e o zero não leva seta nenhuma.
 */
describe("formatDeltaPct / formatDeltaPts", () => {
  it("o triângulo carrega o sinal e o número vai em módulo", () => {
    expect(formatDeltaPct(12)).toBe("▲ 12%");
    expect(formatDeltaPct(-12)).toBe("▼ 12%");
    expect(formatDeltaPts(5)).toBe("▲ 5 pts");
    expect(formatDeltaPts(-5)).toBe("▼ 5 pts");
  });

  /* "▲ 0%" é uma seta de alta ao lado de um número que não subiu — foi o que a captura mostrou. */
  it("zero não leva triângulo", () => {
    expect(formatDeltaPct(0)).toBe("0%");
    expect(formatDeltaPts(0)).toBe("0 pts");
  });
});
