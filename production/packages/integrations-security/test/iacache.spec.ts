import { describe, expect, it } from "vitest";
import { assinarUsageBatch, canonicalJsonDeep, derivarChaveDeUso } from "../src/iacache.js";

const INST = "11111111-1111-4111-8111-111111111111";

describe("canonicalJsonDeep (vetor de ouro: chave fora de ordem, aninhado e unicode)", () => {
  it("ordena em profundidade e preserva unicode", () => {
    expect(canonicalJsonDeep({ b: 1, a: { z: [{ y: 2, x: "ação ☃" }], c: null } })).toBe(
      '{"a":{"c":null,"z":[{"x":"ação ☃","y":2}]},"b":1}',
    );
  });
});

describe("usage-batch: X-Usage-Signature", () => {
  it("determinística, hex de 64, e depende de chave, instalação e corpo", () => {
    const a = assinarUsageBatch("api-key", INST, "{}");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(assinarUsageBatch("api-key", INST, "{}"));
    expect(a).not.toBe(assinarUsageBatch("api-key2", INST, "{}"));
    expect(a).not.toBe(assinarUsageBatch("api-key", "x", "{}"));
    expect(a).not.toBe(assinarUsageBatch("api-key", INST, "{ }"));
    expect(derivarChaveDeUso("api-key", INST)).toHaveLength(32);
  });
});
