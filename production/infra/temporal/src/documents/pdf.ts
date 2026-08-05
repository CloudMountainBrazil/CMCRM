// Porta literal de `prototype/packages/spike-10-documents-meetings/src/documents/pdf.ts`
// (ADR 0010 §4.4/§7): `pdfjs-dist` (build legacy para Node), NUNCA `pdf-parse` — a versão de
// pdf.js empacotada dentro de `pdf-parse@1.1.1` (2017) rejeita tanto um PDF hand-rolled quanto
// a saída de `pdf-lib`/geradores modernos ("bad XRef entry"/"Invalid PDF structure"),
// incompatibilidade confirmada byte a byte no spike, não um problema do PDF de teste.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface ExtractedPage {
  page: number;
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface ExtractedDocument {
  fullText: string;
  pages: ExtractedPage[];
  numPages: number;
}

export async function extractPdfText(data: Buffer): Promise<ExtractedDocument> {
  const loadingTask = getDocument({ data: new Uint8Array(data), useSystemFonts: true, isEvalSupported: false });
  const doc = await loadingTask.promise;

  const extractedPages: ExtractedPage[] = [];
  let fullText = "";
  let offset = 0;

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const text = textContent.items.map((item: any) => ("str" in item ? item.str : "")).join(" ");

    const separator = fullText.length > 0 ? "\n\n" : "";
    const startOffset = offset + separator.length;
    const endOffset = startOffset + text.length;
    extractedPages.push({ page: pageNumber, text, startOffset, endOffset });
    fullText += separator + text;
    offset = endOffset;
  }

  await doc.destroy();
  return { fullText, pages: extractedPages, numPages: doc.numPages };
}
