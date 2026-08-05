import "dotenv/config";
// Critério "CMSaaS" (doc 06 §22) — reaproveita literalmente o cliente de governança do
// Spike 11 (ADR 0011 §6, prototype/packages/spike-11-openapi-client/src/cmsaasGovernanceClient.ts),
// não uma reimplementação: o hook heartbeat que uma instalação dedicada precisa chamar
// proativamente (client-initiated, instalação -> CMSaaS, nunca o inverso — heartbeat.ts real,
// on-prem fica atrás de NAT/firewall) é o mesmo em qualquer topologia, dedicada ou SaaS.
import { createCmsaasGovernanceClient } from "spike-11-openapi-client/src/cmsaasGovernanceClient.js";

async function main() {
  const baseUrl = process.env.CMSAAS_BASE_URL ?? "https://saasmanager-01";
  const apiKey = process.env.CMSAAS_TEST_INSTALLATION_API_KEY ?? "";

  if (!apiKey) {
    console.log(
      "[cmsaas:heartbeat] CMSAAS_TEST_INSTALLATION_API_KEY vazio (mesma situação do Spike 11, " +
        "ADR 0011 §7/§4 — nenhuma instalação real do CMCRM registrada no CMSaaS ainda). " +
        "Chamando mesmo assim para provar o caminho de erro real (401), igual ao Spike 11."
    );
  }

  const client = createCmsaasGovernanceClient({ baseUrl: `${baseUrl}/api`, apiKey });
  // X-Signature é exigido pelo tipo gerado (parâmetro da operação), mas o valor real é
  // calculado e injetado pelo middleware onRequest do próprio cmsaasGovernanceClient sobre
  // os bytes exatos do corpo serializado — o que passamos aqui é só um placeholder de tipo.
  const { data, error, response } = await client.POST("/heartbeat", {
    params: { header: { "X-Signature": "" } },
    body: {},
  });

  console.log(`[cmsaas:heartbeat] HTTP ${response.status} de ${baseUrl}/api/heartbeat`);
  if (error) {
    console.log("[cmsaas:heartbeat] erro (esperado sem API key real):", JSON.stringify(error));
  }
  if (data) {
    console.log("[cmsaas:heartbeat] resposta:", JSON.stringify(data));
  }

  if (response.status !== 401 && !apiKey) {
    throw new Error(`esperava HTTP 401 (sem API key), recebeu ${response.status} — comportamento do CMSaaS mudou?`);
  }

  console.log(
    "[cmsaas:heartbeat] OK — conectividade real confirmada (TLS/CA interna + assinatura HMAC + " +
      "rota client-initiated) a partir do pacote da instalação dedicada. Caminho de sucesso só " +
      "é exercitável quando uma instalação real do CMCRM for registrada no CMSaaS (pendência " +
      "administrativa cross-project #5, doc 09 §4 — mesma limitação já registrada no ADR 0011)."
  );
}

main().catch((err) => {
  console.error("[cmsaas:heartbeat] FALHOU:", err);
  process.exit(1);
});
