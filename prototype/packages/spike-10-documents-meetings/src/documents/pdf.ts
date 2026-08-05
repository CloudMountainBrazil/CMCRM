// Extração real de texto de PDF (doc 06 §12.1 "extração") via `pdfjs-dist` (build legacy para
// Node, sem worker) — trocado do `pdf-parse` inicial: o parser de pdf.js empacotado dentro do
// `pdf-parse@1.1.1` (v1.10.100, de 2017) rejeitava com "bad XRef entry"/"Invalid PDF structure"
// tanto um PDF hand-rolled quanto um PDF gerado pelo `pdf-lib` (ambos válidos, confirmados por
// inspeção byte a byte do xref) — incompatibilidade conhecida de versões antigas de pdf.js com
// saída de geradores modernos. `pdfjs-dist` é a distribuição mantida ativamente do mesmo motor
// usado pelo Firefox, com per-page text content nativo — melhor granularidade de página do que
// o hack de `pagerender` do pdf-parse, não pior.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface ExtractedPage {
  page: number;
  text: string;
  startOffset: number; // offset no texto concatenado do documento inteiro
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
