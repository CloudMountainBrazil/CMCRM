import "dotenv/config";
import { embeddingCostUsd, transcriptionCostUsd, deepgramEstimatedCostUsd } from "../src/documents/cost.js";

function main() {
  const embCost = embeddingCostUsd("text-embedding-3-small", 500);
  console.log(`[prove-cost] custo estimado de embeddings (500 tokens, text-embedding-3-small): US$ ${embCost}`);

  const whisperCost = transcriptionCostUsd("whisper-1", 120);
  console.log(`[prove-cost] custo estimado de transcricao OpenAI whisper-1 (2 min): US$ ${whisperCost}`);

  const deepgramCost = deepgramEstimatedCostUsd(120);
  console.log(`[prove-cost] custo ESTIMADO Deepgram Nova-3 (2 min, tabela publica, sem chamada real): US$ ${deepgramCost}`);
}

main();
