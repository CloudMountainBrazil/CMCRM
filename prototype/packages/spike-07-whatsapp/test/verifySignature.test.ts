import { describe, expect, it } from "vitest";
import { computeSignature, verifySignature } from "../src/webhook/verifySignature.js";

describe("verifySignature", () => {
  it("aceita uma assinatura HMAC válida", () => {
    const secret = "test-secret";
    const body = JSON.stringify({ hello: "world" });
    const signature = computeSignature(secret, body);
    expect(verifySignature(secret, body, signature)).toBe(true);
  });

  it("rejeita corpo adulterado", () => {
    const secret = "test-secret";
    const body = JSON.stringify({ hello: "world" });
    const signature = computeSignature(secret, body);
    expect(verifySignature(secret, body + "x", signature)).toBe(false);
  });

  it("rejeita header ausente", () => {
    expect(verifySignature("test-secret", "{}", undefined)).toBe(false);
  });

  it("rejeita assinatura calculada com outro secret", () => {
    const body = JSON.stringify({ hello: "world" });
    const wrongSignature = computeSignature("outro-secret", body);
    expect(verifySignature("test-secret", body, wrongSignature)).toBe(false);
  });
});
