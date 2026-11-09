import { detectMimeType } from "../storage/mime.js";
import { extractPdfText, type ExtractedDocument } from "./pdf.js";

/**
 * U-INT-05 (QA F2, 08/11/2026, INT-012): `extractAndChunkDocumentActivity` chamava
 * `extractPdfText` para QUALQUER arquivo aceito pelo upload (a UI aceita txt/csv/docx/xlsx/zip
 * além de pdf, `documents.service.ts`) -- um .txt válido estourava dentro do pdfjs ("Invalid
 * PDF structure") e o workflow gravava `falha`/`scanVerdict: "error"` com a mensagem genérica
 * do Temporal, travando o gate "Enviar para pré-vendas" (exige ≥1 documento processado).
 *
 * Ramifica por MIME real (magic bytes, `detectMimeType` -- nunca extensão declarada, mesma
 * disciplina do resto do produto): PDF via pdfjs, texto puro lido direto. Formatos binários
 * sem extrator real aqui (docx/xlsx/zip/imagem/áudio) continuam sem suporte de extração, mas
 * agora falham com uma mensagem legível em vez do erro cru do pdfjs tentando abrir um arquivo
 * que nunca foi PDF.
 */
export async function extractDocumentText(data: Buffer): Promise<ExtractedDocument> {
  const mimeType = detectMimeType(data);
  if (mimeType === "application/pdf") return extractPdfText(data);
  if (mimeType === "text/plain") return extractPlainText(data);
  throw new Error(
    `tipo de documento não suportado para extração de texto/indexação (detectado: ${mimeType}) — só PDF e texto puro têm extrator hoje.`,
  );
}

function extractPlainText(data: Buffer): ExtractedDocument {
  const fullText = data.toString("utf-8");
  return {
    fullText,
    pages: [{ page: 1, text: fullText, startOffset: 0, endOffset: fullText.length }],
    numPages: 1,
  };
}
