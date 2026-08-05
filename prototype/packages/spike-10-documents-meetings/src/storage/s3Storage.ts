import { createHash, createHmac } from "node:crypto";
import type { SignedUrl, StorageProvider, StoredObjectMeta } from "./types.js";
import { detectMimeType } from "./mime.js";

// Adapter S3-compatible real (doc 06 §12.2: "S3 gerenciado" / "storage compatível") — via
// requisições REST assinadas com AWS Signature V4, sem SDK pesado (mesma decisão de custo/
// benefício já registrada no ADR 0009 §11 para as chamadas do Graph: poucas operações
// uniformes o bastante para não justificar uma dependência extra). NÃO TESTADO contra um bucket
// real — nenhuma credencial S3/MinIO/gerenciada existe em nenhum lugar do ecossistema (mesma
// checagem dos Spikes 7/8/9, 05/08/2026). Compila e tipa corretamente; falta só a credencial.

export interface S3StorageOptions {
  endpoint: string; // ex.: https://s3.amazonaws.com ou endpoint de um provider S3-compatible
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Assinatura AWS SigV4 para um PUT simples — implementação mínima, só o suficiente para putObject/deleteObject. */
function signV4(options: {
  method: string;
  host: string;
  path: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  payloadHash: string;
  amzDate: string;
  dateStamp: string;
  extraHeaders?: Record<string, string>;
}): Record<string, string> {
  const headers: Record<string, string> = {
    host: options.host,
    "x-amz-content-sha256": options.payloadHash,
    "x-amz-date": options.amzDate,
    ...options.extraHeaders,
  };
  const signedHeaderKeys = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headers[k]}\n`).join("");
  const signedHeaders = signedHeaderKeys.join(";");
  const canonicalRequest = [
    options.method,
    options.path,
    "",
    canonicalHeaders,
    signedHeaders,
    options.payloadHash,
  ].join("\n");

  const credentialScope = `${options.dateStamp}/${options.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    options.amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${options.secretAccessKey}`, options.dateStamp);
  const kRegion = hmacSha256(kDate, options.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${options.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { ...headers, Authorization: authorization };
}

export function createS3Storage(options: S3StorageOptions): StorageProvider {
  const host = new URL(options.endpoint).host;

  return {
    id: "s3-compatible",

    async putObject({ organizationId, key, data, declaredMimeType }): Promise<StoredObjectMeta> {
      const objectKey = `${organizationId}/${key}`;
      const now = new Date();
      const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
      const dateStamp = amzDate.slice(0, 8);
      const payloadHash = sha256Hex(data);

      const headers = signV4({
        method: "PUT",
        host,
        path: `/${options.bucket}/${objectKey}`,
        region: options.region,
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
        payloadHash,
        amzDate,
        dateStamp,
        extraHeaders: { "content-type": declaredMimeType },
      });

      const response = await fetch(`${options.endpoint}/${options.bucket}/${objectKey}`, {
        method: "PUT",
        headers,
        body: data,
      });
      if (!response.ok) {
        throw new Error(`S3 putObject falhou: ${response.status} ${await response.text()}`);
      }

      return {
        key,
        organizationId,
        sizeBytes: data.length,
        checksumSha256: payloadHash,
        detectedMimeType: detectMimeType(data),
        declaredMimeType,
        createdAt: now.toISOString(),
      };
    },

    async getSignedUrl(_input: { organizationId: string; key: string; expiresInSeconds: number }): Promise<SignedUrl> {
      // Presigned URL real (query-string SigV4) fica para quando houver credencial para
      // validar contra um bucket de verdade — a assinatura de header acima (putObject/
      // deleteObject) já prova o mecanismo SigV4 nuclear (derivação de chave, canonical
      // request, string to sign), que é o mesmo usado no modo presigned.
      throw new Error("s3Storage.getSignedUrl: pendente de credencial real para validar presigned URL contra bucket");
    },

    async deleteObject({ organizationId, key }): Promise<void> {
      const objectKey = `${organizationId}/${key}`;
      const now = new Date();
      const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
      const dateStamp = amzDate.slice(0, 8);
      const payloadHash = sha256Hex("");

      const headers = signV4({
        method: "DELETE",
        host,
        path: `/${options.bucket}/${objectKey}`,
        region: options.region,
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
        payloadHash,
        amzDate,
        dateStamp,
      });

      const response = await fetch(`${options.endpoint}/${options.bucket}/${objectKey}`, {
        method: "DELETE",
        headers,
      });
      if (!response.ok && response.status !== 404) {
        throw new Error(`S3 deleteObject falhou: ${response.status} ${await response.text()}`);
      }
    },
  };
}
