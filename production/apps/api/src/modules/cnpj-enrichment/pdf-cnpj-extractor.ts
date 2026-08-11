// Duplicado deliberadamente de `infra/temporal/src/documents/pdf.ts` (mesmo motivo de
// `agent-catalog.ts`/`token-crypto.ts`: 2 processos independentemente deployáveis, sem
// pacote de workspace compartilhado entre `apps/api` e `infra/temporal`) — só a extração de
// texto (nenhum chunking/embedding aqui, o Cartão CNPJ oficial da Receita Federal é 1 página
// com texto selecionável, não precisa da pipeline completa de `documents`).
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function extractPdfFullText(data: Buffer): Promise<string> {
  const loadingTask = getDocument({
    data: new Uint8Array(data),
    useSystemFonts: true,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;

  let fullText = "";
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const text = textContent.items.map((item: any) => ("str" in item ? item.str : "")).join(" ");
    fullText += (fullText.length > 0 ? "\n\n" : "") + text;
  }

  await doc.destroy();
  return fullText;
}
