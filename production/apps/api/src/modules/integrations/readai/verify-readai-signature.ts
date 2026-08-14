import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Fase 7 do doc 14 — verificação HMAC do webhook do Read.ai, MESMO padrão de
 * `communications/whatsapp/verify-signature.ts` (ADR 0007 §4.1): HMAC-SHA256 do corpo bruto
 * (`rawBody`) com o segredo configurado pela organização (`integration_settings.secret_ciphertext`
 * → `webhookSecret`, decifrado por `decryptSecret`), comparação **timing-safe**.
 *
 * ⚠ **Convenção própria, documentada aqui por não haver especificação real do Read.ai
 * disponível neste ambiente** (diferente do WhatsApp, cujo formato `X-Hub-Signature-256:
 * sha256=<hex>` vem de doc real da Meta): o header escolhido é `X-Readai-Signature`, valor o
 * hex puro do HMAC-SHA256 (sem prefixo `sha256=`). Se a organização configurar o Read.ai real
 * e o provedor usar um header/formato diferente, é uma troca de UMA linha aqui — a função já
 * separa "extrair o hex esperado" de "comparar" para isso não exigir tocar no controller.
 */
export function computeReadaiSignature(webhookSecret: string, rawBody: string): string {
  return createHmac("sha256", webhookSecret).update(rawBody, "utf8").digest("hex");
}

export function verifyReadaiSignature(
  webhookSecret: string,
  rawBody: string,
  headerValue: string | undefined,
): boolean {
  if (!headerValue) return false;
  const expected = computeReadaiSignature(webhookSecret, rawBody);
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(headerValue.trim());
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}
