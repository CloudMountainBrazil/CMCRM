import { describe, expect, it } from "vitest";
import { parseRetryAfterSeconds, DEFAULT_THROTTLE_RETRY_SECONDS, GraphThrottledError } from "../src/graph/errors.js";

describe("parsing do header Retry-After (doc 06 §22 'throttling' — critério ausente no Spike 8)", () => {
  it("interpreta um valor em segundos (formato real do Graph)", () => {
    expect(parseRetryAfterSeconds("30")).toBe(30);
  });

  it("aceita zero como valor válido (distinto de 'ausente')", () => {
    expect(parseRetryAfterSeconds("0")).toBe(0);
  });

  it("interpreta uma data HTTP absoluta (previsto pela RFC, mesmo que não observado na prática)", () => {
    const now = new Date("2026-08-05T12:00:00Z");
    expect(parseRetryAfterSeconds("Wed, 05 Aug 2026 12:00:45 GMT", now)).toBe(45);
  });

  it("retorna null quando o header está ausente", () => {
    expect(parseRetryAfterSeconds(undefined)).toBeNull();
    expect(parseRetryAfterSeconds(null)).toBeNull();
  });

  it("retorna null quando o header é ilegível, nunca assume 0 silenciosamente", () => {
    expect(parseRetryAfterSeconds("nao-e-um-numero-nem-uma-data")).toBeNull();
  });
});

describe("GraphThrottledError carrega o Retry-After em ms para a Activity do Temporal", () => {
  it("expõe retryAfterMs e statusCode", () => {
    const error = new GraphThrottledError(429, 30_000);
    expect(error.retryAfterMs).toBe(30_000);
    expect(error.statusCode).toBe(429);
    expect(error.name).toBe("GraphThrottledError");
  });
});

it("fallback conservador documentado, nunca zero", () => {
  expect(DEFAULT_THROTTLE_RETRY_SECONDS).toBeGreaterThan(0);
});
