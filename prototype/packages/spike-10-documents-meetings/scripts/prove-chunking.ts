import "dotenv/config";
import { readFile } from "node:fs/promises";
import { extractPdfText } from "../src/documents/pdf.js";
import { chunkDocument } from "../src/documents/chunking.js";
import { buildCitation, formatCitation } from "../src/documents/citation.js";

async function main() {
  const data = await readFile("data/fixture.pdf");
  const extracted = await extractPdfText(data);
  const chunks = chunkDocument(extracted, { maxChars: 40, overlapChars: 10 });
  console.log(`[prove-chunking] ${chunks.length} chunks gerados`);
  for (const chunk of chunks) {
    const citation = buildCitation("fixture.pdf", chunk);
    console.log(`[prove-chunking] chunk ${chunk.index} (p.${chunk.page}): ${formatCitation(citation)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
