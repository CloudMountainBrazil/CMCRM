import "dotenv/config";
import { createOpenAiModelProvider } from "../src/providers/openai.js";

async function main() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY ausente no .env");

  const provider = createOpenAiModelProvider(apiKey, "gpt-4o-mini");
  const result = await provider.generateText({
    system: "Responda em português, em uma frase curta.",
    messages: [{ role: "user", content: "Em uma frase, o que é um CRM B2B?" }],
    maxOutputTokens: 100,
  });

  console.log("=== prova: chamada real OpenAI ===");
  console.log("provider:", provider.id);
  console.log("texto:", result.text);
  console.log("finishReason:", result.finishReason);
  console.log("usage:", result.usage);
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
