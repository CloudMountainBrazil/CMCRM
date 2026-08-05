// Prova "errors" (doc 06 §22) contra infraestrutura REAL, sem mock: chama os endpoints reais
// e vivos de saasmanager-01 (CMSaaS) e home-comercial-01 (PreSales) SEM credencial válida e
// confirma que o cliente gerado decodifica o envelope de erro real
// ({"success":false,"message":"..."}) — mesma checagem manual feita em 05/08/2026 com curl
// antes de escrever qualquer código deste spike.
import { createCmsaasGovernanceClient } from "../src/cmsaasGovernanceClient.js";

async function main() {
  const client = createCmsaasGovernanceClient({
    baseUrl: "https://saasmanager-01/api",
    apiKey: "chave-invalida-de-proposito",
  });

  const { data, error, response } = await client.GET("/heartbeat/license-status");

  console.log(`[prove-errors-real] HTTP ${response.status}`);
  if (response.status !== 401) {
    throw new Error(`esperado 401, recebido ${response.status}`);
  }
  if (data !== undefined) {
    throw new Error("esperado nenhum 'data' no caminho de erro (union deveria ir para 'error')");
  }
  if (!error || error.success !== false || typeof error.message !== "string") {
    throw new Error(`envelope de erro não bate com o formato real: ${JSON.stringify(error)}`);
  }
  console.log(`[prove-errors-real] envelope real decodificado: ${JSON.stringify(error)}`);

  const homeComercial = await fetch("https://home-comercial-01/api/projects/test-project-id/proposals");
  console.log(`[prove-errors-real] home-comercial-01 sem sessão: HTTP ${homeComercial.status}`);
  if (homeComercial.status !== 401) {
    throw new Error(`esperado 401 do PreSales, recebido ${homeComercial.status}`);
  }
  const body = (await homeComercial.json()) as { success: boolean; message: string };
  if (body.success !== false || typeof body.message !== "string") {
    throw new Error(`envelope de erro do PreSales não bate: ${JSON.stringify(body)}`);
  }
  console.log(`[prove-errors-real] PreSales envelope real: ${JSON.stringify(body)}`);

  console.log("[prove-errors-real] OK — errors validados contra dois servidores reais e vivos");
}

main().catch((err) => {
  console.error("[prove-errors-real] FALHOU:", err);
  process.exit(1);
});
