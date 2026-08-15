import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Fase 7 (doc 10 §3): tokens OAuth (access/refresh) e segredos de watch/subscription NUNCA em
 * texto plano em repouso — mesmo raciocínio do motor de retenção/criptografia de e-mail já
 * fechado no ADR 0008 §6 (AES-256-GCM, chave por instalação). Formato de saída:
 * `<iv base64>:<authTag base64>:<ciphertext base64>` — os 3 componentes que o GCM exige para
 * decifrar, concatenados numa única string para caber numa coluna `text`.
 *
 * Fail-fast deliberado (doc 00 §5 regra 7, mesma disciplina do `loadWhatsappGraphConfig` da
 * Fase 5): `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` ausente ou com tamanho errado é um erro real,
 * nunca uma chave sintética gerada silenciosamente — isso re-cifraria tokens diferentes a cada
 * boot e tornaria qualquer token já persistido irrecuperável.
 *
 * Consolidado num pacote de workspace compartilhado (doc 18 §2 Fase 1, item 4) — antes vivia
 * duplicado em `apps/api` e `infra/temporal` (mesmo algoritmo, mesma chave — dois lugares para
 * manter consistentes era risco de segurança real, não só estilo). `INTEGRATIONS_TOKEN_ENCRYPTION_KEY`
 * continua precisando ser o MESMO valor nos `.env` de `apps/api` e `infra/temporal` — um token
 * cifrado por um processo é decifrável pelo outro só porque a chave é igual, nunca porque o
 * código é o mesmo pacote.
 */
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;

function loadKey(): Buffer {
  const base64Key = process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY;
  if (!base64Key) {
    throw new Error(
      "INTEGRATIONS_TOKEN_ENCRYPTION_KEY ausente — necessária para cifrar/decifrar tokens de integração em repouso (copiar .env.example para .env; apps/api e infra/temporal precisam do MESMO valor).",
    );
  }
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new Error(
      `INTEGRATIONS_TOKEN_ENCRYPTION_KEY deve decodificar para 32 bytes (AES-256) — decodificou para ${key.length} bytes.`,
    );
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
    throw new Error(
      "Formato inválido de segredo cifrado de integração (esperado iv:authTag:ciphertext).",
    );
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
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, "base64")),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}
