// Prova "upload" (doc 06 §22). O padrão real do ecossistema para envio de arquivo a uma IA
// roteada pelo CMSaaS é base64-em-JSON (server/utils/aiProxyClient.ts real, ProxyFileInput
// { mimeType, base64Data }), não multipart/form-data — mantido aqui por consistência com o
// contrato já em produção. Duas partes: (1) uma chamada REAL contra saasmanager-01 com um
// payload de arquivo de verdade, confirmando que o corpo trafega, chega ao endpoint real e é
// rejeitado só na camada de autenticação (401), não por incompatibilidade de rede/TLS/shape a
// nível HTTP; (2) contra um mock local, confirma que o payload sobrevive à serialização do
// cliente byte a byte (o servidor real não pode ser usado para provar isso sem uma API key
// válida, que não existe — ver ADR 0011 §4).
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createCmsaasGovernanceClient } from "../src/cmsaasGovernanceClient.js";

const SAMPLE_FILE = {
  mime_type: "application/pdf",
  base64_data: Buffer.from("prova-upload-spike-11").toString("base64"),
};

async function testRealReachability() {
  const client = createCmsaasGovernanceClient({ baseUrl: "https://saasmanager-01/api", apiKey: "invalida" });
  const { response, error } = await client.POST("/ai-proxy/generate-json", {
    body: { task_type: "document_analysis", provider: "openai", model: "gpt-5", prompt: "analise este arquivo", files: [SAMPLE_FILE] },
  });
  console.log(`[prove-upload] chamada real com arquivo anexado: HTTP ${response.status}`);
  if (response.status !== 401 || !error) {
    throw new Error(`esperado 401 (rejeitado só na auth, não no shape), recebido ${response.status}`);
  }
  console.log("[prove-upload] OK real — corpo com arquivo trafegou até a auth real sem erro de rede/shape");
}

async function testPayloadSurvivesSerialization() {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ success: true, text: "echo", input_tokens: 1, output_tokens: 1, billed_cost_usd: 0, received_files: body.files }));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const client = createCmsaasGovernanceClient({ baseUrl: `http://127.0.0.1:${port}`, apiKey: "mock" });
    const { data, error } = await client.POST("/ai-proxy/generate-json", {
      body: { task_type: "document_analysis", provider: "openai", model: "gpt-5", prompt: "x", files: [SAMPLE_FILE] },
    });
    if (error || !data) throw new Error("mock local rejeitou a chamada");
    const receivedFiles = (data as unknown as { received_files: typeof SAMPLE_FILE[] }).received_files;
    if (receivedFiles[0]?.base64_data !== SAMPLE_FILE.base64_data || receivedFiles[0]?.mime_type !== SAMPLE_FILE.mime_type) {
      throw new Error("payload do arquivo não sobreviveu intacto à serialização do cliente");
    }
    console.log("[prove-upload] OK mock — base64_data/mime_type idênticos ida e volta");
  } finally {
    server.close();
  }
}

async function main() {
  await testRealReachability();
  await testPayloadSurvivesSerialization();
}

main().catch((err) => {
  console.error("[prove-upload] FALHOU:", err);
  process.exit(1);
});
