import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentRefused, extractDocumentText } from "../src/documents/text-extraction.js";

/**
 * L6/F06: o leitor local com arquivos de verdade (`fixtures/leitor/gerar.py`, conteúdo
 * inventado). Precisa de python3, poppler, tesseract (por, eng, osd) e antiword, os mesmos da
 * imagem do worker e do passo de CI.
 */
const file = (name: string) => readFileSync(new URL(`./fixtures/leitor/${name}`, import.meta.url));
const read = (name: string) => extractDocumentText(file(name));
const truth = JSON.parse(file("gabarito.json").toString("utf8")) as string[];
const words = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
const KEYS = ["12.345.678/0001-95", "1.284.650,40", "14/01/2027", "7731.000482/2026-18"];

/** Fração das palavras do gabarito presentes no texto lido (cada ocorrência conta uma vez). */
function accuracy(text: string): number {
  const found = new Map<string, number>();
  for (const w of words(text)) found.set(w, (found.get(w) ?? 0) + 1);
  const expected = words(truth.join("\n"));
  let hits = 0;
  for (const w of expected) {
    const n = found.get(w) ?? 0;
    if (n > 0) {
      hits++;
      found.set(w, n - 1);
    }
  }
  return hits / expected.length;
}

const refusal = async (name: string) => {
  const err = await read(name).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DocumentRefused);
  return (err as DocumentRefused).code;
};

describe("leitor local de arquivo", { timeout: 240_000 }, () => {
  it("PDF com texto: duas páginas, com os deslocamentos de cada uma", async () => {
    const doc = await read("edital.pdf");
    expect(doc.numPages).toBe(2);
    for (const key of KEYS) expect(doc.fullText).toContain(key);
    expect(doc.pages[1]!.text).toContain("menor preço global");
    for (const p of doc.pages) expect(doc.fullText.slice(p.startOffset, p.endOffset)).toBe(p.text);
    expect(doc.note).toBeNull();
  });

  it("Word: parágrafos, tabela, digitalização anexada; trecho oculto fica fora", async () => {
    const doc = await read("termo.docx");
    expect(doc.fullText).toContain("Licenças de uso");
    expect(doc.fullText).toMatch(/Quantidade \| 150/);
    expect(doc.fullText).not.toContain("TEXTO_OCULTO_NAO_LER");
    expect(doc.fullText).toContain("204");
    expect(doc.note).toContain("reconhecido em imagem");
  });

  it("Word antigo (.doc)", async () => {
    const doc = await read("termo.doc");
    expect(doc.fullText).toContain("CNPJ 12.345.678/0001-95");
  });

  it.each(["custos.xlsx", "custos.xls"])("Excel %s: moeda, data e aba oculta", async (name) => {
    const doc = await read(name);
    expect(doc.fullText).toContain("R$ 1.000,40");
    expect(doc.fullText).toContain("14/01/2027");
    expect(doc.fullText).not.toContain("PLANILHA_OCULTA_NAO_LER");
    expect(doc.note).toContain("ocultos");
  });

  it("planilha grande (20 mil linhas, 80 mil células) lê até a última linha", async () => {
    const doc = await read("planilha-grande.xlsx");
    expect(doc.fullText).toContain("Serviço fictício 20000");
  });

  it("texto em Windows-1252 mantém os acentos", async () => {
    expect((await read("notas.txt")).fullText).toContain("Órgão: Companhia Fictícia");
  });

  it("acima de 300 páginas: lê as 300 e avisa", async () => {
    const doc = await read("longo.pdf");
    expect(doc.numPages).toBe(305);
    expect(doc.fullText).toContain("Folha 300");
    expect(doc.fullText).not.toContain("Folha 301");
    expect(doc.note).toContain("Leitura parcial");
  });

  // Piso um pouco abaixo do medido, para acusar regressão sem oscilar.
  it.each([
    ["digitalizado.pdf", 0.95],
    ["digitalizado.png", 0.95],
    ["foto-torta-7.jpg", 0.9],
    ["foto-torta-13.jpg", 0.75],
    ["foto-deitada.jpg", 0.9],
    ["foto-invertida.webp", 0.9],
    ["baixa-resolucao.png", 0.75],
    ["desfocada.jpg", 0.8],
  ])("texto em imagem: %s", async (name, floor) => {
    let text = "";
    try {
      text = (await read(name)).fullText;
    } catch (e) {
      if (!(e instanceof DocumentRefused) || e.code !== "empty") throw e;
    }
    const score = accuracy(text);
    const keys = KEYS.filter((k) => text.includes(k)).length;
    process.stdout.write(`OCR ${name}: palavras ${(score * 100).toFixed(1)}% campos ${keys}/4\n`);
    expect(score).toBeGreaterThanOrEqual(floor);
  });

  it("foto ruim: a leitura sai marcada como baixa confiança, nunca como certa", async () => {
    const doc = await read("foto-ruim.jpg");
    const keys = KEYS.filter((k) => doc.fullText.includes(k)).length;
    process.stdout.write(`OCR foto-ruim.jpg: palavras ${(accuracy(doc.fullText) * 100).toFixed(1)}% campos ${keys}/4\n`);
    expect(doc.note).toContain("baixa confiança");
  });

  it("imagem nítida não recebe o aviso de baixa confiança", async () => {
    expect((await read("digitalizado.png")).note).not.toContain("baixa confiança");
  });

  it.each(["digitalizado.pdf", "foto-torta-7.jpg", "foto-torta-13.jpg", "foto-deitada.jpg", "foto-invertida.webp", "baixa-resolucao.png", "desfocada.jpg"])(
    "campo importante lido errado nunca sai sem o aviso: %s",
    async (name) => {
      const doc = await read(name);
      const low = doc.note?.includes("baixa confiança") ?? false;
      const keys = KEYS.filter((k) => doc.fullText.includes(k)).length;
      process.stdout.write(`AVISO ${name}: ${low} campos ${keys}/4\n`);
      if (keys < KEYS.length) expect(low).toBe(true);
    },
  );

  it.each([
    ["com-senha.pdf", "password"],
    ["com-senha.xlsx", "password"],
    ["com-macro.docx", "unsafe"],
    ["bomba.docx", "limit"],
    ["planilha-acima.xlsx", "limit"],
    ["imagem-gigante.png", "limit"],
    ["corrompido.pdf", "invalid"],
    ["corrompido.docx", "invalid"],
  ])("recusa %s (%s) com motivo claro", async (name, code) => {
    expect(await refusal(name)).toBe(code);
  });

  it("o tipo vem do conteúdo: executável e binário não viram texto", async () => {
    for (const head of [
      [0x4d, 0x5a, 0x90, 0x00],
      [0x00, 0x01, 0x02, 0x03],
    ]) {
      await expect(extractDocumentText(Buffer.from(head))).rejects.toMatchObject({
        code: "unsupported",
      });
    }
  });

  it("leitura que passa do tempo é recusada, e o processo continua lendo", async () => {
    await expect(
      extractDocumentText(file("digitalizado.png"), { timeoutMs: 100 }),
    ).rejects.toMatchObject({ code: "timeout" });
    expect((await read("edital.pdf")).numPages).toBe(2);
  });
});
