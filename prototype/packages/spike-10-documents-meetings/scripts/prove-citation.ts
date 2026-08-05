import "dotenv/config";
import { readFile } from "node:fs/promises";
import { extractPdfText } from "../src/documents/pdf.js";
import { chunkDocument } from "../src/documents/chunking.js";
import { buildCitation, formatCitation } from "../src/documents/citation.js";

async function main() {
  const data = await readFile("data/fixture.pdf");
  const extracted = await extractPdfText(data);
  const chunks = chunkDocument(extracted);
  const best = chunks[0]!;
  const citation = buildCitation("fixture.pdf", best, 0.87);
  console.log("[prove-citation] citacao real montada a partir de PDF real:", JSON.stringify(citation, null, 2));
  console.log("[prove-citation] formatada:", formatCitation(citation));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
