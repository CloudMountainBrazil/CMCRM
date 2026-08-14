import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeReadaiSignature,
  verifyReadaiSignature,
} from "../../src/modules/integrations/readai/verify-readai-signature.js";

/**
 * Fase 7 do doc 14 — verificação HMAC do webhook do Read.ai. Mesmo estilo de teste que o
 * verificador do WhatsApp usaria (`verify-signature.ts`): 401 sem assinatura, 401 com
 * assinatura errada, 200 (aceito) com assinatura correta, timing-safe contra assinatura de
 * tamanho diferente (não pode lançar/derrubar o processo, só recusar).
 */
describe("verifyReadaiSignature", () => {
  const secret = randomBytes(32).toString("hex");
  const body = JSON.stringify({ meetingId: "ext-123", summary: "resumo real de teste" });

  it("aceita quando o header bate com o HMAC-SHA256 real do corpo", () => {
    const signature = computeReadaiSignature(secret, body);
    expect(verifyReadaiSignature(secret, body, signature)).toBe(true);
  });

  it("rejeita quando o header está ausente", () => {
    expect(verifyReadaiSignature(secret, body, undefined)).toBe(false);
  });

  it("rejeita quando o header não bate (HMAC calculado com outra chave)", () => {
    const differentKey = randomBytes(32).toString("hex");
    const signatureFromDifferentKey = createHmac("sha256", differentKey)
      .update(body, "utf8")
      .digest("hex");
    expect(verifyReadaiSignature(secret, body, signatureFromDifferentKey)).toBe(false);
  });

  it("rejeita corpo adulterado mesmo com a assinatura de um corpo diferente", () => {
    const signatureForOtherBody = computeReadaiSignature(secret, body);
    const tamperedBody = body.replace("resumo real", "resumo FORJADO");
    expect(verifyReadaiSignature(secret, tamperedBody, signatureForOtherBody)).toBe(false);
  });

  it("rejeita assinatura de tamanho diferente sem lançar (timing-safe real, não só regex)", () => {
    expect(() => verifyReadaiSignature(secret, body, "abc")).not.toThrow();
    expect(verifyReadaiSignature(secret, body, "abc")).toBe(false);
  });
});
