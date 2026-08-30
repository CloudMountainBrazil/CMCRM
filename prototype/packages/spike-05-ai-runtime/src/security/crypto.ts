import { randomBytes, createCipheriv, createDecipheriv, scryptSync } from "node:crypto";

// Mesmo padrão do CMSaaS (fleet-manager/server/utils/security.ts encryptSecret/decryptSecret) -
// AES-256-GCM com uma master key derivada de env, nunca a chave em si armazenada em disco junto
// com o segredo. Reimplementado aqui (não importado do fleet-manager) porque este pacote é um
// protótipo isolado do CMCRM, sem dependência de runtime em outro repositório.
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const SALT = "cmcrm-spike05-byo-credentials"; // fixo e não secreto - só separa o domínio do KDF

function deriveKey(masterKey: string): Buffer {
  return scryptSync(masterKey, SALT, 32);
}

function getMasterKey(): string {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!raw || raw.length < 16) {
    throw new Error("CREDENTIAL_ENCRYPTION_KEY precisa estar configurada (>=16 chars) para cifrar/decifrar credenciais BYO.");
  }
  return raw;
}

export function encryptSecret(plainText: string): string {
  const key = deriveKey(getMasterKey());
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString("hex"), authTag.toString("hex"), encrypted.toString("hex")].join(":");
}

export function decryptSecret(encryptedText: string): string {
  const key = deriveKey(getMasterKey());
  const [ivHex, authTagHex, dataHex] = encryptedText.split(":");
  if (!ivHex || !authTagHex || !dataHex) {
    throw new Error("Formato de credencial cifrada inválido.");
  }
  // `authTagLength` explicito: sem ele o Node aceita qualquer tamanho de tag que o texto
  // cifrado disser ter. Uma tag truncada e mais facil de forjar por tentativa, e quem monta o
  // texto cifrado e justamente quem se quer nao confiar aqui — fixar 16 bytes tira essa escolha
  // de quem envia e devolve para este codigo.
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, "hex"), { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
  return decrypted.toString("utf8");
}

// Nunca logar a chave inteira - só um fingerprint estável para correlacionar logs sem expor o
// segredo (mesmo objetivo de "logs sanitizados", doc 06 §11.8).
export function maskSecret(secret: string): string {
  if (secret.length <= 8) return "****";
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}
