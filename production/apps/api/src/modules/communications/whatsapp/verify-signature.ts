import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Porta real de `prototype/packages/spike-07-whatsapp/src/webhook/verifySignature.ts` (ADR
 * 0007 §4.1, já validado com payload sintético no spike) para dentro do módulo de produção
 * — mesma lógica, sem reescrita. Meta assina o corpo do webhook com HMAC-SHA256 usando o App
 * Secret, no header `X-Hub-Signature-256` (formato "sha256=<hex>"); é o único jeito de saber
 * que um POST em `/communications/webhook` realmente veio da Meta.
 */
export function computeSignature(appSecret: string, rawBody: string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
}

export function verifyWhatsappSignature(
  appSecret: string,
  rawBody: string,
  headerValue: string | undefined,
): boolean {
  if (!headerValue) return false;
  const expected = computeSignature(appSecret, rawBody);
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(headerValue);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}
