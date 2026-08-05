import { describe, it, expect, beforeAll } from "vitest";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractPdfText } from "../src/documents/pdf.js";
import { chunkDocument } from "../src/documents/chunking.js";
import { buildCitation } from "../src/documents/citation.js";

const execFileAsync = promisify(execFile);

describe("extractPdfText + chunkDocument + buildCitation (pipeline real, sem rede)", () => {
  beforeAll(async () => {
    await execFileAsync("tsx", ["scripts/make-fixture-pdf.ts"]);
  });

  it("extrai texto real de um PDF real de 2 paginas, preservando pagina/offset", async () => {
    const data = await readFile("data/fixture.pdf");
    const extracted = await extractPdfText(data);

    expect(extracted.numPages).toBe(2);
    expect(extracted.pages[0]!.text).toContain("Ata da reuniao de vendas");
    expect(extracted.pages[1]!.text).toContain("Decisoes e proximos passos");
    expect(extracted.fullText).toContain("Ata da reuniao de vendas");
    expect(extracted.fullText).toContain("Decisoes e proximos passos");
  });

  it("chunking preserva referencia real de pagina e offset, respeitando overlap", async () => {
    const data = await readFile("data/fixture.pdf");
    const extracted = await extractPdfText(data);
    const chunks = chunkDocument(extracted, { maxChars: 30, overlapChars: 5 });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(30);
      expect([1, 2]).toContain(chunk.page);
      expect(chunk.endOffset - chunk.startOffset).toBe(chunk.text.length);
    }
    // overlap real: o inicio de um chunk deve coincidir com dentro do chunk anterior
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i]!.startOffset).toBeLessThan(chunks[i - 1]!.endOffset);
    }
  });

  it("rejeita overlap >= maxChars (parametro invalido)", async () => {
    const data = await readFile("data/fixture.pdf");
    const extracted = await extractPdfText(data);
    expect(() => chunkDocument(extracted, { maxChars: 10, overlapChars: 10 })).toThrow();
  });

  it("citacao real carrega pagina/trecho reais do PDF, nunca de um chunk sintetico", async () => {
    const data = await readFile("data/fixture.pdf");
    const extracted = await extractPdfText(data);
    const chunks = chunkDocument(extracted);
    const citation = buildCitation("fixture.pdf", chunks[0]!, 0.9);

    expect(citation.documentName).toBe("fixture.pdf");
    expect(citation.page).toBe(1);
    expect(citation.excerpt).toContain("Ata da reuniao de vendas");
    expect(citation.score).toBe(0.9);
  });
});
