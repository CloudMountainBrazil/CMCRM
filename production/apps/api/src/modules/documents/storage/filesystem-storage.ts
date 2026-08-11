import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { detectMimeType } from "./mime.js";

/**
 * Porta quase literal de `prototype/packages/spike-10-documents-meetings/src/storage/
 * filesystemStorage.ts` (ADR 0010 §4.1) — doc 06 §12.2 permite explicitamente "filesystem
 * somente para instalação pequena, se aprovado", mesma topologia dedicada de host único desta
 * instalação (doc 10 §2 item 2, ADR 0012). Isolamento por tenant (doc 06 §12.3): toda chave é
 * prefixada por `organizationId`, com checagem explícita contra `../` escapando do diretório
 * do tenant.
 *
 * Diferente do spike (que passava o arquivo inteiro em base64 pelo input do workflow): aqui
 * `apps/api` grava o arquivo em disco SINCRONAMENTE no próprio handler do upload (gravação
 * local, rápida, não é o trabalho "longo" que precisa de Temporal) e só then inicia o workflow
 * com a `storage_key` — o worker do Temporal (mesmo host, doc 10 §2 item 2) lê o mesmo arquivo
 * do mesmo `FILESYSTEM_STORAGE_ROOT` compartilhado. Evita depender do limite de payload de
 * mensagem do Temporal para arquivos maiores, decisão registrada nesta fase (doc 10 §6).
 */
export interface StoredObjectMeta {
  key: string;
  organizationId: string;
  sizeBytes: number;
  checksumSha256: string;
  detectedMimeType: string;
  declaredMimeType: string;
  createdAt: string;
}

export interface SignedUrl {
  url: string;
  expiresAt: string;
}

function objectPath(root: string, organizationId: string, key: string): string {
  const full = join(root, organizationId, key);
  const tenantRoot = join(root, organizationId);
  // Achado Baixo da revisão de segurança da Fase 3 (defesa em profundidade, não explorável
  // hoje porque `organizationId`/`key` são UUID): `startsWith` sozinho aceita um irmão de
  // prefixo comum (ex. tenantRoot=".../abc" casaria ".../abc2/..."); comparar com o
  // separador de diretório junto fecha essa classe de bypass também.
  if (full !== tenantRoot && !full.startsWith(tenantRoot + sep)) {
    throw new Error(`chave de objeto inválida (fora do escopo do tenant): ${key}`);
  }
  return full;
}

export async function putObject(
  root: string,
  input: { organizationId: string; key: string; data: Buffer; declaredMimeType: string },
): Promise<StoredObjectMeta> {
  const path = objectPath(root, input.organizationId, input.key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, input.data);

  const checksumSha256 = createHash("sha256").update(input.data).digest("hex");
  const detectedMimeType = detectMimeType(input.data);

  return {
    key: input.key,
    organizationId: input.organizationId,
    sizeBytes: input.data.length,
    checksumSha256,
    detectedMimeType,
    declaredMimeType: input.declaredMimeType,
    createdAt: new Date().toISOString(),
  };
}

export async function readStoredObject(
  root: string,
  organizationId: string,
  key: string,
): Promise<Buffer> {
  return readFile(objectPath(root, organizationId, key));
}

export async function deleteObject(
  root: string,
  organizationId: string,
  key: string,
): Promise<void> {
  await rm(objectPath(root, organizationId, key), { force: true });
}

export function getSignedUrl(
  root: string,
  hmacSecret: string,
  input: { organizationId: string; key: string; expiresInSeconds: number },
): SignedUrl {
  const expiresAtMs = Date.now() + input.expiresInSeconds * 1000;
  const payload = `${input.organizationId}:${input.key}:${expiresAtMs}`;
  const signature = createHmac("sha256", hmacSecret).update(payload).digest("hex");
  const url = `file://${objectPath(root, input.organizationId, input.key)}?expires=${expiresAtMs}&sig=${signature}`;
  return { url, expiresAt: new Date(expiresAtMs).toISOString() };
}

export function verifySignedUrl(
  hmacSecret: string,
  input: { organizationId: string; key: string; expiresAtMs: number; signature: string },
): { valid: boolean; reason?: string } {
  if (Date.now() > input.expiresAtMs) return { valid: false, reason: "expirada" };
  const payload = `${input.organizationId}:${input.key}:${input.expiresAtMs}`;
  const expected = createHmac("sha256", hmacSecret).update(payload).digest("hex");
  if (expected.length !== input.signature.length)
    return { valid: false, reason: "assinatura invalida" };
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(input.signature)))
    return { valid: false, reason: "assinatura invalida" };
  return { valid: true };
}

export function objectPathFor(root: string, organizationId: string, key: string): string {
  return objectPath(root, organizationId, key);
}

/**
 * CMCRM-P3-003 (Fase 3, segurança — Alto): única forma sancionada de montar uma chave de
 * storage a partir de entrada de upload — NUNCA incorporar `fileName`/qualquer dado do
 * cliente na chave (isso é o que causava o path traversal corrigido nesta fase). O nome
 * original do arquivo é responsabilidade do chamador persistir separadamente (coluna de
 * metadado), nunca do path físico.
 */
export function buildStorageKey(prefix: string, id: string): string {
  return `${prefix}/${id}/${randomUUID()}`;
}
