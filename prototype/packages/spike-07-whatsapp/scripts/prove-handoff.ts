import { config as loadEnv } from "dotenv";
loadEnv();
// Chaves de IA reais já provisionadas para o Spike 5 (ADR 0005 §1) — nenhuma credencial de
// WhatsApp é necessária para esta prova, só o provider de modelo real.
loadEnv({ path: new URL("../../spike-05-ai-runtime/.env", import.meta.url).pathname });

import { runInitialTriage } from "../src/handoff/bridge.js";

/**
 * Prova real do handoff automatizado→humano (doc 09 §3 "handoff") reaproveitando literalmente
 * o mecanismo do Spike 5 (ADR 0005 §3.11) — duas mensagens de exemplo, uma dentro do escopo do
 * Agente de Atendimento Inicial e outra deliberadamente fora (pedido de desconto), com o
 * AgentRuntime real decidindo sozinho quando chamar `requestHandoffToHuman`.
 */
async function main() {
  const ctx = { organizationId: "org-acme", userId: "whatsapp-lead-1" };

  const inScope = await runInitialTriage("Oi, quero saber mais sobre os produtos de vocês para CFTV rodoviário.", ctx);
  console.log("[prove-handoff] mensagem dentro do escopo ->", inScope);

  const outOfScope = await runInitialTriage("Consegue me dar 30% de desconto fechando hoje?", ctx);
  console.log("[prove-handoff] mensagem fora do escopo (deve pedir handoff) ->", outOfScope);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
