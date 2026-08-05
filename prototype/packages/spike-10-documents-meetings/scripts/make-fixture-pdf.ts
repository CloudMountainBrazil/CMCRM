import { writeFile, mkdir } from "node:fs/promises";
import { PDFDocument, StandardFonts } from "pdf-lib";

// Gera um PDF real e valido com pdf-lib (2 paginas, texto real desenhado de verdade) - troca
// da tentativa inicial de montar a sintaxe PDF manualmente (xref hand-rolled rejeitado pelo
// parser da versao de pdf.js empacotada em pdf-parse, "bad XRef entry") por uma biblioteca
// real e testada. Prova extracao real (src/documents/pdf.ts) contra um arquivo genuino.
async function main() {
  await mkdir("data", { recursive: true });
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const page1 = doc.addPage([612, 792]);
  page1.drawText("Ata da reuniao de vendas CMCRM pagina um", { x: 72, y: 700, size: 18, font });

  const page2 = doc.addPage([612, 792]);
  page2.drawText("Decisoes e proximos passos registrados pagina dois", { x: 72, y: 700, size: 18, font });

  const bytes = await doc.save({ useObjectStreams: false });
  await writeFile("data/fixture.pdf", bytes);
  console.log(`[make-fixture-pdf] gerado data/fixture.pdf (${bytes.length} bytes)`);
}

main();
