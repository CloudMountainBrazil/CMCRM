import "dotenv/config";
import { z } from "zod";
import { createAnthropicModelProvider } from "../src/providers/anthropic.js";

const OpportunitySummarySchema = z.object({
  companyName: z.string(),
  estimatedStage: z.enum(["qualificacao", "proposta", "negociacao", "fechado"]),
  riskLevel: z.enum(["baixo", "medio", "alto"]),
  nextAction: z.string(),
});

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY ausente no .env");

  const provider = createAnthropicModelProvider(apiKey, "claude-haiku-4-5");
  const note =
    "Reunião com a Acme Rodovias hoje: eles pediram uma nova proposta comercial revisada, " +
    "o orçamento já foi aprovado pelo diretor financeiro, mas o contato sumiu há 3 semanas " +
    "sem responder e-mail nem WhatsApp - risco de perder o negócio para concorrente.";

  const result = await provider.generateObject<z.infer<typeof OpportunitySummarySchema>>({
    system: "Extraia dados estruturados de uma nota de vendas de CRM.",
    prompt: `Nota: ${note}`,
    schema: OpportunitySummarySchema,
    maxOutputTokens: 300,
  });

  const parsed = OpportunitySummarySchema.safeParse(result.object);

  console.log("=== prova: structured output real (generateObject) ===");
  console.log("provider:", provider.id);
  console.log("objeto gerado:", result.object);
  console.log("validação Zod local do objeto retornado:", parsed.success ? "OK" : parsed.error);
  console.log("usage:", result.usage);

  if (!parsed.success) {
    throw new Error("Objeto gerado não passou na validação Zod - structured output não confiável.");
  }
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
