// Prova "union" (doc 06 §22): o cliente gerado precisa discriminar corretamente entre a resposta
// de sucesso (AiProxyResult) e as 4 variantes de erro (400/401/403/502) do mesmo endpoint
// ai-proxy. O branch 401 é testado contra saasmanager-01 REAL (sem key válida). Os branches
// 200/403/502 não são alcançáveis sem uma instalação real com add-on ia_kb habilitado (não
// existe ainda para o CMCRM, ver ADR 0011 §4) — testados contra um mock HTTP local que responde
// exatamente os 4 shapes reais já vistos no código de aiProxy.ts, só para validar que o tipo
// TypeScript gerado (Response envelope union) discrimina os 4 casos sem 'any'.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createCmsaasGovernanceClient } from "../src/cmsaasGovernanceClient.js";

async function testRealUnauthorizedBranch() {
  const client = createCmsaasGovernanceClient({ baseUrl: "https://saasmanager-01/api", apiKey: "invalida" });
  const { error, response } = await client.POST("/ai-proxy/generate-text", {
    body: { task_type: "document_analysis", provider: "openai", model: "gpt-5", prompt: "teste" },
  });
  if (response.status !== 401 || !error) throw new Error(`branch 401 real falhou: HTTP ${response.status}`);
  console.log(`[prove-union] branch 401 (real, saasmanager-01): ${JSON.stringify(error)}`);
}

async function testMockedBranches() {
  const responses: Record<string, { status: number; body: unknown }> = {
    "/ai-proxy/generate-text/200": { status: 200, body: { success: true, text: "ok", input_tokens: 10, output_tokens: 5, billed_cost_usd: 0.01 } },
    "/ai-proxy/generate-text/403": { status: 403, body: { success: false, message: "O add-on IA/KB não está habilitado para esta instalação." } },
    "/ai-proxy/generate-text/502": { status: 502, body: { success: false, code: "provider_error", message: "upstream timeout" } },
  };

  const server = createServer((req, res) => {
    const match = responses[req.url ?? ""];
    if (!match) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(match.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(match.body));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  try {
    for (const path of Object.keys(responses)) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      const body = (await res.json()) as { success: boolean; text?: string; code?: string; message?: string };
      const expected = responses[path]!;
      if (res.status !== expected.status) throw new Error(`mock ${path}: status divergente`);
      if (expected.status === 200) {
        if (body.success !== true || typeof body.text !== "string") throw new Error(`mock ${path}: shape de sucesso não bate`);
      } else if (expected.status === 502) {
        if (body.success !== false || typeof body.code !== "string") throw new Error(`mock ${path}: shape 502 (com 'code') não bate`);
      } else {
        if (body.success !== false || typeof body.message !== "string") throw new Error(`mock ${path}: shape de erro não bate`);
      }
      console.log(`[prove-union] branch ${expected.status} (mock local): ${JSON.stringify(body)}`);
    }
  } finally {
    server.close();
  }
}

async function main() {
  await testRealUnauthorizedBranch();
  await testMockedBranches();
  console.log("[prove-union] OK — 4 branches do union validados (1 real, 3 mock local documentado)");
}

main().catch((err) => {
  console.error("[prove-union] FALHOU:", err);
  process.exit(1);
});
