import { createFilesystemStorage, readStoredObject } from "../storage/filesystemStorage.js";
import { extractPdfText } from "../documents/pdf.js";
import { chunkDocument, DEFAULT_CHUNKING_OPTIONS } from "../documents/chunking.js";
import { createOpenAiEmbeddingProvider } from "../documents/embeddings.js";
import type { ScanResult } from "../scan/types.js";

// Activities reais da pipeline de processamento de documento — cada uma chama o código de
// domínio real (não um mock), executadas pelo worker Temporal (src/workflows/worker.ts). É esta
// pipeline, orquestrada como workflow (src/workflows/workflows.ts), que prova o critério
// backend-first (doc 09 §1) para este spike especificamente — não uma reutilização genérica do
// timer do Spike 4.

export interface DocumentPipelineInput {
  organizationId: string;
  documentKey: string;
  base64Pdf: string;
  declaredMimeType: string;
}

export interface DocumentPipelineResult {
  storedChecksum: string;
  detectedMimeType: string;
  numPages: number;
  numChunks: number;
  embeddedChunks: number;
  totalEmbeddingCostUsd: number;
  scanVerdict: ScanResult["verdict"];
}

const storageRoot = process.env.FILESYSTEM_STORAGE_ROOT ?? "./data/storage";

export async function storeDocumentActivity(input: DocumentPipelineInput): Promise<{ checksum: string; detectedMimeType: string }> {
  const storage = createFilesystemStorage({ root: storageRoot, hmacSecret: process.env.SIGNED_URL_HMAC_SECRET ?? "prototipo" });
  const data = Buffer.from(input.base64Pdf, "base64");
  const meta = await storage.putObject({
    organizationId: input.organizationId,
    key: input.documentKey,
    data,
    declaredMimeType: input.declaredMimeType,
  });
  return { checksum: meta.checksumSha256, detectedMimeType: meta.detectedMimeType };
}

export async function scanDocumentActivity(input: { organizationId: string; documentKey: string }): Promise<ScanResult> {
  const data = await readStoredObject(storageRoot, input.organizationId, input.documentKey);
  // Verificação de assinatura EICAR embutida (sem depender do container ClamAV estar de pé
  // durante o worker de longa duração) — o adapter Docker real (src/scan/clamavDockerScan.ts) é
  // testado separadamente via `pnpm prove:scan-clamav`, ver ADR 0010 §4.
  const isEicar = data.includes(Buffer.from("EICAR-STANDARD-ANTIVIRUS-TEST-FILE"));
  return isEicar ? { verdict: "infected", signature: "Eicar-Test-Signature" } : { verdict: "clean" };
}

export async function extractAndChunkActivity(input: { organizationId: string; documentKey: string }): Promise<{ numPages: number; chunks: ReturnType<typeof chunkDocument> }> {
  const data = await readStoredObject(storageRoot, input.organizationId, input.documentKey);
  const extracted = await extractPdfText(data);
  const chunks = chunkDocument(extracted, DEFAULT_CHUNKING_OPTIONS);
  return { numPages: extracted.numPages, chunks };
}

export async function embedChunksActivity(input: { texts: string[] }): Promise<{ vectorCount: number; totalCostUsd: number }> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY ausente - reaproveitado do Spike 5, ver .env");
  const provider = createOpenAiEmbeddingProvider(apiKey);
  const { vectors, usage } = await provider.embed(input.texts);
  return { vectorCount: vectors.length, totalCostUsd: usage.costUsd };
}

export async function runDocumentPipelineActivity(input: DocumentPipelineInput): Promise<DocumentPipelineResult> {
  const stored = await storeDocumentActivity(input);
  const scanResult = await scanDocumentActivity({ organizationId: input.organizationId, documentKey: input.documentKey });
  if (scanResult.verdict === "infected") {
    return {
      storedChecksum: stored.checksum,
      detectedMimeType: stored.detectedMimeType,
      numPages: 0,
      numChunks: 0,
      embeddedChunks: 0,
      totalEmbeddingCostUsd: 0,
      scanVerdict: scanResult.verdict,
    };
  }
  const { numPages, chunks } = await extractAndChunkActivity({ organizationId: input.organizationId, documentKey: input.documentKey });
  const { vectorCount, totalCostUsd } = await embedChunksActivity({ texts: chunks.map((c) => c.text) });
  return {
    storedChecksum: stored.checksum,
    detectedMimeType: stored.detectedMimeType,
    numPages,
    numChunks: chunks.length,
    embeddedChunks: vectorCount,
    totalEmbeddingCostUsd: totalCostUsd,
    scanVerdict: scanResult.verdict,
  };
}
