import "dotenv/config";
import { readFile } from "node:fs/promises";
import { extractPdfText } from "../src/documents/pdf.js";
import { chunkDocument } from "../src/documents/chunking.js";
import { createOpenAiEmbeddingProvider } from "../src/documents/embeddings.js";

async function main() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error("[prove-embeddings] OPENAI_API_KEY ausente - copie de spike-05-ai-runtime/.env");
    process.exit(1);
  }
  const data = await readFile("data/fixture.pdf");
  const extracted = await extractPdfText(data);
  const chunks = chunkDocument(extracted);
  console.log(`[prove-embeddings] gerando embeddings reais para ${chunks.length} chunks via OpenAI text-embedding-3-small`);

  const provider = createOpenAiEmbeddingProvider(apiKey);
  const { vectors, usage } = await provider.embed(chunks.map((c) => c.text));

  console.log(`[prove-embeddings] vetores recebidos: ${vectors.length}`);
  console.log(`[prove-embeddings] dimensao do primeiro vetor: ${vectors[0]?.length}`);
  console.log(`[prove-embeddings] usage real:`, usage);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
