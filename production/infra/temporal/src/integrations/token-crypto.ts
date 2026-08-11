import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Duplicado deliberadamente de `apps/api/src/modules/integrations/shared/token-crypto.ts` —
 * mesmo motivo de `watch-renewal-timing.ts` (2 processos independentemente deployáveis, sem
 * pacote de workspace compartilhado). `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` precisa ser o MESMO
 * valor nos `.env` de `apps/api` e `infra/temporal` — um token cifrado por um só é decifrável
 * pelo outro.
 */
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;

function loadKey(): Buffer {
  const base64Key = process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY;
  if (!base64Key) {
    throw new Error("INTEGRATIONS_TOKEN_ENCRYPTION_KEY ausente (worker do Temporal precisa do mesmo valor usado por apps/api).");
  }
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new Error(`INTEGRATIONS_TOKEN_ENCRYPTION_KEY deve decodificar para 32 bytes (AES-256) — decodificou para ${key.length} bytes.`);
  }
  return key;
}

export function encryptSecret(plaintext: string): string {
  const key = loadKey();
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
}

export function decryptSecret(encoded: string): string {
  const key = loadKey();
  const [ivB64, authTagB64, ciphertextB64] = encoded.split(":");
  if (!ivB64 || !authTagB64 || !ciphertextB64) {
    throw new Error("Formato inválido de segredo cifrado de integração (esperado iv:authTag:ciphertext).");
  }
  // CMCRM-P3-018 (Fase 3, segurança — Baixo, defesa em profundidade, achado do semgrep
  // `gcm-no-tag-length`): sem `authTagLength` fixo, o Node aceita tag truncado (4-16
  // bytes), reduzindo a resistência a forja do GCM de 2^-128 para até 2^-32. Exige que o
  // atacante já consiga escrever o blob cifrado no banco (pré-requisito alto), mas o fix
  // é uma linha.
  const authTag = Buffer.from(authTagB64, "base64");
  if (authTag.length !== 16) {
    throw new Error("Tag de autenticação GCM com tamanho inválido (esperado 16 bytes).");
  }
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, "base64"), {
    authTagLength: 16,
  });
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertextB64, "base64")), decipher.final()]);
  return plaintext.toString("utf8");
}
