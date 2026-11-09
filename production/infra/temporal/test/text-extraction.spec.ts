import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractDocumentText } from "../src/documents/text-extraction.js";

/**
 * U-INT-05 (QA F2, 08/11/2026, INT-012): `extractAndChunkDocumentActivity` chamava
 * `extractPdfText` para QUALQUER arquivo -- um .txt válido (320 B no achado real) estourava
 * dentro do pdfjs ("Invalid PDF structure") e a Activity falhava com a mensagem genérica do
 * Temporal, travando o gate "Enviar para pré-vendas" (exige ≥1 documento processado). Este
 * teste prova os TRÊS ramos de `extractDocumentText` (`text-extraction.ts`): texto puro extrai
 * direto, PDF continua extraindo via pdfjs (regressão), e um tipo sem extrator falha com
 * mensagem legível em vez do erro cru do pdfjs.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

describe("extractDocumentText ramifica por MIME real (U-INT-05/INT-012)", () => {
  it("texto puro (.txt/.csv): extrai direto, sem passar pelo pdfjs", async () => {
    const texto = "Edital de pregão eletrônico nº 42/2026 — objeto: licenciamento de CRM.";
    const extraido = await extractDocumentText(Buffer.from(texto, "utf-8"));

    expect(extraido.fullText).toBe(texto);
    expect(extraido.numPages).toBe(1);
    expect(extraido.pages).toEqual([
      { page: 1, text: texto, startOffset: 0, endOffset: texto.length },
    ]);
  });

  it("PDF real continua extraindo via pdfjs (regressão: o ramo antigo não quebrou)", async () => {
    const pdfBuffer = readFileSync(path.resolve(here, "../../../e2e/fixtures/fixture.pdf"));
    const extraido = await extractDocumentText(pdfBuffer);

    expect(extraido.numPages).toBeGreaterThan(0);
    expect(extraido.pages.length).toBe(extraido.numPages);
  });

  it("tipo sem extrator (ex. binário não-PDF/texto): falha com mensagem legível, nunca o erro cru do pdfjs", async () => {
    // Nem assinatura conhecida (mime.ts) nem texto imprimível -- cai em application/octet-stream.
    const binario = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe, 0x00, 0x10, 0x00, 0x00]);

    await expect(extractDocumentText(binario)).rejects.toThrow(
      /tipo de documento não suportado para extração.*application\/octet-stream/,
    );
  });
});
