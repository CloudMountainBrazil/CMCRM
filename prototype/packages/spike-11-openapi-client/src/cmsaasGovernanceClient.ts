import createClient from "openapi-fetch";
import { createHmac } from "node:crypto";
import type { paths } from "./generated/cmsaas-governance.js";

// Este É o hook que o CMCRM precisa implementar do lado cliente para que o CMSaaS centralize
// a governança de custo/token de IA (pendência cross-project #5, doc 09 §4) — mesmo contrato
// já usado hoje pelo PreSales (server/utils/fleetLicense.ts + aiProviders.ts, saasmanager-01
// real). Não existe "hook exposto pelo CMCRM para o CMSaaS chamar": o CMSaaS nunca chama a
// instalação (installations ficam atrás de NAT/firewall, comentário real em heartbeat.ts) — é
// sempre a instalação (aqui, o futuro backend do CMCRM) quem inicia heartbeat/ai-proxy. Ver
// ADR 0011 §5.

export interface CmsaasGovernanceClientOptions {
  baseUrl: string;
  apiKey: string;
}

export function signHeartbeatBody(apiKey: string, rawBody: string): string {
  return createHmac("sha256", apiKey).update(rawBody).digest("hex");
}

export function createCmsaasGovernanceClient(opts: CmsaasGovernanceClientOptions) {
  const client = createClient<paths>({
    baseUrl: opts.baseUrl,
    headers: { Authorization: `Bearer ${opts.apiKey}` },
  });

  // POST /heartbeat exige X-Signature = HMAC-SHA256(apiKey, rawBody) sobre os bytes EXATOS do
  // corpo (server/middleware/apiKeyAuth.ts requireHmacSignature, real) — openapi-fetch serializa
  // o corpo internamente, então a assinatura só pode ser calculada interceptando a Request já
  // montada (clone().text()) antes de despachar, não a partir do objeto JS original.
  client.use({
    async onRequest({ request }) {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/heartbeat") && request.method === "POST") {
        const rawBody = await request.clone().text();
        const signature = signHeartbeatBody(opts.apiKey, rawBody);
        const signed = new Request(request, { headers: new Headers(request.headers) });
        signed.headers.set("X-Signature", signature);
        return signed;
      }
      return undefined;
    },
  });

  return client;
}

export type CmsaasGovernanceClient = ReturnType<typeof createCmsaasGovernanceClient>;
