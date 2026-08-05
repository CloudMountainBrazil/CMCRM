import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta assina o corpo do webhook com HMAC-SHA256 usando o App Secret, no header
 * `X-Hub-Signature-256` (formato "sha256=<hex>"). Validar isso é o único jeito de saber que um
 * POST em /webhook realmente veio da Meta, e não de qualquer request forjado batendo na porta
 * pública exposta pelo túnel — sem isso, o endpoint aceitaria eventos de qualquer origem.
 */
export function computeSignature(appSecret: string, rawBody: string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
}

export function verifySignature(appSecret: string, rawBody: string, headerValue: string | undefined): boolean {
  if (!headerValue) return false;
  const expected = computeSignature(appSecret, rawBody);
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(headerValue);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}
