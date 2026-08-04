import { createHmac } from "node:crypto";

/**
 * RFC 6238 (TOTP) puro, sem dependência externa. Achado real deste spike (ver ADR): o
 * campo `totpSecret` que o Keycloak devolve na tela de enrollment é a string bruta usada
 * diretamente como chave HMAC (`secret.getBytes()` no código do Keycloak) — NÃO é Base32.
 * O Base32 só aparece na "chave manual"/QR mostrada ao usuário (`Base32(secret bytes)`),
 * para compatibilidade com apps autenticadores. Confirmado empiricamente: decodificar a
 * chave manual em Base32 devolve exatamente os bytes do `totpSecret` bruto.
 */
export function generateTotp(rawSecret: string, timeSeconds: number = Date.now() / 1000, period = 30, digits = 6): string {
  const counter = Math.floor(timeSeconds / period);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const hmac = createHmac("sha1", Buffer.from(rawSecret, "utf8")).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binCode =
    ((hmac[offset]! & 0x7f) << 24) | ((hmac[offset + 1]! & 0xff) << 16) | ((hmac[offset + 2]! & 0xff) << 8) | (hmac[offset + 3]! & 0xff);
  const code = binCode % 10 ** digits;
  return code.toString().padStart(digits, "0");
}
