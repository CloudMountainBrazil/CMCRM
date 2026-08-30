import "dotenv/config";
import express from "express";
import type { Server } from "node:http";
import { createCredentialsRouter } from "../src/credentials/api.js";
import { resolveModelProvider } from "../src/providers/resolve.js";

// Prova o critério "BYO" (doc06 §22 Spike08) fim a fim: 1) sobe o painel de controle real (a
// mesma API que scripts/serve-credentials-api.ts expõe), 2) um tenant cadastra sua PRÓPRIA
// credencial via HTTP real (PUT /api/ai/credentials/:provider), 3) o resolver de providers
// (src/providers/resolve.ts) prioriza essa credencial sobre a chave temporária de plataforma, 4)
// uma chamada real ao modelo acontece usando a chave BYO recém-cadastrada.
//
// A chave usada aqui é a mesma chave real da Anthropic já disponível no .env (fonte temporária
// CMSaaS) - o que está sendo provado é o MECANISMO de resolução BYO-primeiro, não uma chave de
// cliente externa real (este spike não tem uma).
async function withServer(port: number): Promise<Server> {
  const app = express();
  app.use(createCredentialsRouter());
  return new Promise((resolve) => {
    const server = app.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function main() {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (!anthropicKey) throw new Error("ANTHROPIC_API_KEY ausente no .env");

  const port = 4056;
  const server = await withServer(port);
  const baseUrl = `http://127.0.0.1:${port}`;
  const organizationId = "org-byo-proof";

  try {
    console.log("=== prova: BYO Key via painel de controle real ===");

    // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request -- 127.0.0.1: o alvo e o servidor que este proprio script sobe duas linhas acima, e o trafego nunca sai da maquina. Nao ha TLS a exigir de um socket de loopback.
    const putRes = await fetch(`${baseUrl}/api/ai/credentials/anthropic`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Organization-Id": organizationId },
      body: JSON.stringify({ apiKey: anthropicKey }),
    });
    const putBody = await putRes.json();
    console.log("PUT /api/ai/credentials/anthropic ->", putRes.status, putBody);
    if (!putRes.ok) throw new Error("Falha ao salvar credencial BYO via API.");

    // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request -- 127.0.0.1: o alvo e o servidor que este proprio script sobe duas linhas acima, e o trafego nunca sai da maquina. Nao ha TLS a exigir de um socket de loopback.
    const listRes = await fetch(`${baseUrl}/api/ai/credentials`, { headers: { "X-Organization-Id": organizationId } });
    const listBody = (await listRes.json()) as any;
    console.log("GET /api/ai/credentials ->", listRes.status, listBody);
    if (!listBody.credentials?.some((c: any) => c.provider === "anthropic")) {
      throw new Error("Credencial BYO não apareceu na listagem - mascarada, mas presente.");
    }

    const resolved = resolveModelProvider({ organizationId, userId: "user-teste" }, "anthropic", "claude-haiku-4-5");
    console.log("resolução de provider -> source:", resolved.source, "| provider:", resolved.provider.id);
    if (resolved.source !== "byo") throw new Error(`Esperava source="byo", obteve "${resolved.source}" - resolução não priorizou BYO.`);

    const result = await resolved.provider.generateText({
      messages: [{ role: "user", content: "Responda só: BYO funcionando." }],
      maxOutputTokens: 20,
    });
    console.log("chamada real usando a chave BYO recém-cadastrada -> texto:", result.text);

    // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request -- 127.0.0.1: o alvo e o servidor que este proprio script sobe duas linhas acima, e o trafego nunca sai da maquina. Nao ha TLS a exigir de um socket de loopback.
    const delRes = await fetch(`${baseUrl}/api/ai/credentials/anthropic`, { method: "DELETE", headers: { "X-Organization-Id": organizationId } });
    console.log("DELETE /api/ai/credentials/anthropic ->", delRes.status, await delRes.json());

    console.log("\nBYO provado: cadastro real via painel de controle -> resolução prioriza BYO -> chamada real usando a chave do tenant.");
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
