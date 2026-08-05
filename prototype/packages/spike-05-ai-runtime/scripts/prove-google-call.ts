import "dotenv/config";
import { createGoogleModelProvider } from "../src/providers/google.js";

async function main() {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY ausente no .env");

  const provider = createGoogleModelProvider(apiKey, "gemini-3.5-flash");
  const result = await provider.generateText({
    system: "Responda em português, em uma frase curta.",
    messages: [{ role: "user", content: "Em uma frase, o que é multi-tenancy?" }],
    maxOutputTokens: 1500,
  });

  console.log("=== prova: chamada real Google (Gemini) ===");
  console.log("provider:", provider.id);
  console.log("texto:", result.text);
  console.log("finishReason:", result.finishReason);
  console.log("usage:", result.usage);
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
