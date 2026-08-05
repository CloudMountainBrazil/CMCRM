import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SignedUrl, StorageProvider, StoredObjectMeta } from "./types.js";
import { detectMimeType } from "./mime.js";

// Adapter real de StorageProvider sobre filesystem — doc 06 §12.2 permite explicitamente
// "filesystem somente para instalação pequena, se aprovado". Testável de ponta a ponta sem
// nenhuma credencial: grava de verdade em disco, calcula checksum SHA-256 real, detecta MIME
// real por magic bytes (não confia no `declaredMimeType` do chamador) e simula URL assinada
// com HMAC + expiração (mesmo espírito de "URL assinada com prazo" do S3, sem depender do S3).
//
// Isolamento por tenant (doc 06 §12.3 "isolamento"): toda chave é prefixada por
// `organizationId`, nunca um caminho compartilhado entre tenants.

export interface FilesystemStorageOptions {
  root: string;
  hmacSecret: string;
}

function objectPath(root: string, organizationId: string, key: string): string {
  // path.join normaliza ".."; ainda assim recusamos qualquer resultado que escape da raiz do
  // tenant — checagem explícita porque `key` pode vir de entrada de usuário.
  const full = join(root, organizationId, key);
  const tenantRoot = join(root, organizationId);
  if (!full.startsWith(tenantRoot)) {
    throw new Error(`chave de objeto inválida (fora do escopo do tenant): ${key}`);
  }
  return full;
}

export function createFilesystemStorage(options: FilesystemStorageOptions): StorageProvider {
  return {
    id: "filesystem",

    async putObject({ organizationId, key, data, declaredMimeType }): Promise<StoredObjectMeta> {
      const path = objectPath(options.root, organizationId, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);

      const checksumSha256 = createHash("sha256").update(data).digest("hex");
      const detectedMimeType = detectMimeType(data);

      return {
        key,
        organizationId,
        sizeBytes: data.length,
        checksumSha256,
        detectedMimeType,
        declaredMimeType,
        createdAt: new Date().toISOString(),
      };
    },

    async getSignedUrl({ organizationId, key, expiresInSeconds }): Promise<SignedUrl> {
      const expiresAtMs = Date.now() + expiresInSeconds * 1000;
      const payload = `${organizationId}:${key}:${expiresAtMs}`;
      const signature = createHmac("sha256", options.hmacSecret).update(payload).digest("hex");
      // Protótipo: URL simulada (file://) carregando os mesmos componentes que uma URL assinada
      // real do S3 carregaria (recurso, expiração, assinatura) — o mecanismo de verificação
      // (verifySignedUrl) é o que importa provar aqui, não o esquema de transporte real.
      const url = `file://${objectPath(options.root, organizationId, key)}?expires=${expiresAtMs}&sig=${signature}`;
      return { url, expiresAt: new Date(expiresAtMs).toISOString() };
    },

    async deleteObject({ organizationId, key }): Promise<void> {
      const path = objectPath(options.root, organizationId, key);
      await rm(path, { force: true });
    },
  };
}

export function verifySignedUrl(
  hmacSecret: string,
  input: { organizationId: string; key: string; expiresAtMs: number; signature: string }
): { valid: boolean; reason?: string } {
  if (Date.now() > input.expiresAtMs) {
    return { valid: false, reason: "expirada" };
  }
  const payload = `${input.organizationId}:${input.key}:${input.expiresAtMs}`;
  const expected = createHmac("sha256", hmacSecret).update(payload).digest("hex");
  if (expected.length !== input.signature.length) return { valid: false, reason: "assinatura invalida" };
  const a = Buffer.from(expected);
  const b = Buffer.from(input.signature);
  if (!timingSafeEqual(a, b)) return { valid: false, reason: "assinatura invalida" };
  return { valid: true };
}

export async function readStoredObject(root: string, organizationId: string, key: string): Promise<Buffer> {
  return readFile(objectPath(root, organizationId, key));
}
