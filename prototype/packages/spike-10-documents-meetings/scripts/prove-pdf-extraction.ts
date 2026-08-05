import "dotenv/config";
import { readFile } from "node:fs/promises";
import { extractPdfText } from "../src/documents/pdf.js";

async function main() {
  const data = await readFile("data/fixture.pdf");
  const extracted = await extractPdfText(data);
  console.log(`[prove-pdf] numPages: ${extracted.numPages}`);
  for (const page of extracted.pages) {
    console.log(`[prove-pdf] pagina ${page.page} (offset ${page.startOffset}-${page.endOffset}): "${page.text}"`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
