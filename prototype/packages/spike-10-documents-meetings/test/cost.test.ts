import { describe, it, expect } from "vitest";
import { embeddingCostUsd, transcriptionCostUsd, deepgramEstimatedCostUsd } from "../src/documents/cost.js";

describe("calculo de custo (doc 06 §12.1 'custo')", () => {
  it("embeddingCostUsd escala linearmente com tokens", () => {
    const cost1 = embeddingCostUsd("text-embedding-3-small", 1_000_000);
    expect(cost1).toBeCloseTo(0.02, 5);
    const cost2 = embeddingCostUsd("text-embedding-3-small", 2_000_000);
    expect(cost2).toBeCloseTo(0.04, 5);
  });

  it("modelo de embedding desconhecido cai no preco default (nao lanca erro)", () => {
    expect(() => embeddingCostUsd("modelo-inexistente", 1000)).not.toThrow();
  });

  it("transcriptionCostUsd calcula por minuto", () => {
    const cost = transcriptionCostUsd("whisper-1", 60);
    expect(cost).toBeCloseTo(0.006, 5);
  });

  it("deepgramEstimatedCostUsd usa a tabela publica documentada, sem chamada real", () => {
    const cost = deepgramEstimatedCostUsd(60);
    expect(cost).toBeCloseTo(0.0043, 5);
  });
});
