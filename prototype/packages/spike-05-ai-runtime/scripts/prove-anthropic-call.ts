import "dotenv/config";
import { createAnthropicModelProvider } from "../src/providers/anthropic.js";

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY ausente no .env");

  const provider = createAnthropicModelProvider(apiKey, "claude-haiku-4-5");
  const result = await provider.generateText({
    system: "Responda em português, em uma frase curta.",
    messages: [{ role: "user", content: "Em uma frase, o que é RLS (row-level security)?" }],
    maxOutputTokens: 100,
  });

  console.log("=== prova: chamada real Anthropic ===");
  console.log("provider:", provider.id);
  console.log("texto:", result.text);
  console.log("finishReason:", result.finishReason);
  console.log("usage:", result.usage);
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
