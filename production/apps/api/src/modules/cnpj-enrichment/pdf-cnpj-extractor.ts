// Duplicado deliberadamente de `infra/temporal/src/documents/pdf.ts` (mesmo motivo de
// `agent-catalog.ts`/`token-crypto.ts`: 2 processos independentemente deployáveis, sem
// pacote de workspace compartilhado entre `apps/api` e `infra/temporal`) — só a extração de
// texto (nenhum chunking/embedding aqui, o Cartão CNPJ oficial da Receita Federal é 1 página
// com texto selecionável, não precisa da pipeline completa de `documents`).
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function extractPdfFullText(data: Buffer): Promise<string> {
  // pdfjs-dist 6.x (doc 18 §2 Fase 1, item 8 — bump preventivo de 2 majors, 4.9.155 -> 6.2.108):
  // `isEvalSupported` foi removida de `DocumentInitParameters` (o motor de eval-based
  // otimizacoes que essa flag controlava saiu da biblioteca) — nunca usávamos rendering, só
  // extração de texto, então a opção não fazia nada relevante aqui; removida sem substituto.
  // `PDFDocumentProxy` perdeu `.destroy()` — o cleanup agora só existe em
  // `loadingTask.destroy()` (a task, não o documento resolvido).
  const loadingTask = getDocument({
    data: new Uint8Array(data),
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;

  let fullText = "";
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const text = textContent.items.map((item) => ("str" in item ? item.str : "")).join(" ");
    fullText += (fullText.length > 0 ? "\n\n" : "") + text;
  }

  await loadingTask.destroy();
  return fullText;
}
