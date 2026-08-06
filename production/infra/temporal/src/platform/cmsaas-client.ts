import { createHmac, createPublicKey, verify as cryptoVerify } from "node:crypto";

/**
 * Fase 12 (doc 10 §3): cliente real do hook de governança do CMSaaS (ADR 0011 §6) — reaproveita
 * o DESENHO provado no Gate E, Spike 11/12 (`prototype/packages/spike-11-openapi-client/src/
 * cmsaasGovernanceClient.ts`, `X-Signature = HMAC-SHA256(apiKey, rawBody)`), mas escrito à mão
 * em vez de `openapi-fetch` + codegen: o contrato real que esta fase precisa (heartbeat +
 * ai-proxy, confirmado contra `saasmanager-01` em 06/08/2026) tem só 2 endpoints estáveis — a
 * máquina de codegen do spike (pensada para uma spec maior/em evolução) seria peso morto aqui.
 * Decisão registrada no doc 10 §6, não uma divergência silenciosa do ADR 0011.
 */

export interface LicenseStatusPayload {
  installation_id: string;
  customer_name: string;
  customer_city: string | null;
  customer_state: string | null;
  customer_logo_base64: string | null;
  status: "active" | "suspended";
  block_mode: "full_lockout" | "read_only" | null;
  modules: string[];
  plan_name: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  issued_at: string;
  valid_until: string;
}

export interface IaKbBillingCycle {
  cycle_start: string;
  cycle_end: string;
  markup_percent_at_close: string;
  real_cost_usd: string;
  billed_cost_usd: string;
  call_count: number;
  status: string;
}

export interface HeartbeatResponse {
  success: boolean;
  license?: LicenseStatusPayload;
  signature?: string;
  commands?: Array<{ id: string; type: string; payload: unknown }>;
  commands_signature?: string;
  ia_kb_billing?: IaKbBillingCycle | null;
  message?: string;
}

// Chave pública Ed25519 do CMSaaS (`saasmanager-01`, `signing_keys.public_key`, `key_an91ehk76`)
// — metade PÚBLICA do par, não é segredo (mesmo padrão de `FLEET_MANAGER_PUBLIC_KEY` em
// `commercial-assistant-ai/server/utils/fleetLicense.ts`, confirmado real em 06/08/2026): baked
// no build, nunca obtida em runtime, para uma resposta de heartbeat comprometida não poder
// trocar a chave de verificação por uma do atacante.
const CMSAAS_LICENSE_PUBLIC_KEY = "MCowBQYDK2VwAyEAhHOq3vmwve6en5Zy8CcL5GQwceu5W1FXZlkJ3BQHaxs=";

/** Canonical JSON (chaves ordenadas) — precisa bater byte a byte com `canonicalJson` do lado CMSaaS (`server/utils/licenseSigning.ts`) para a assinatura verificar. */
function canonicalJson(payload: unknown): string {
  return JSON.stringify(payload, Object.keys(payload as Record<string, unknown>).sort());
}

export function verifyLicenseSignature(payload: LicenseStatusPayload, signatureBase64: string): boolean {
  try {
    const publicKey = createPublicKey({ key: Buffer.from(CMSAAS_LICENSE_PUBLIC_KEY, "base64"), format: "der", type: "spki" });
    const data = Buffer.from(canonicalJson(payload), "utf8");
    return cryptoVerify(null, data, publicKey, Buffer.from(signatureBase64, "base64"));
  } catch {
    return false;
  }
}

export interface CmsaasClientOptions {
  baseUrl: string;
  apiKey: string;
}

/** `X-Signature` real (`server/middleware/apiKeyAuth.ts requireHmacSignature`) — HMAC-SHA256 sobre os bytes EXATOS do corpo, usando a própria API key como segredo. */
export function signHeartbeatBody(apiKey: string, rawBody: string): string {
  return createHmac("sha256", apiKey).update(rawBody).digest("hex");
}

export interface HeartbeatRequest {
  system_info?: {
    node_version?: string;
    app_version?: string;
    app_git_sha?: string;
  };
}

/** `POST /heartbeat` real (client-initiated, instalação → CMSaaS, ADR 0011 §5) — sem retry aqui (a Activity que chama isto já tem `proxyActivities` retry, doc 10 §3). */
export async function submitHeartbeat(opts: CmsaasClientOptions, body: HeartbeatRequest): Promise<{ status: number; data: HeartbeatResponse }> {
  const rawBody = JSON.stringify(body);
  const signature = signHeartbeatBody(opts.apiKey, rawBody);
  const response = await fetch(`${opts.baseUrl}/api/heartbeat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
      "X-Signature": signature,
    },
    body: rawBody,
  });
  const data = (await response.json()) as HeartbeatResponse;
  return { status: response.status, data };
}

export interface AiProxyCallInput {
  task_type: string;
  provider: string;
  model: string;
  prompt: string;
}

export interface AiProxyResult {
  success: true;
  text: string;
  input_tokens: number;
  output_tokens: number;
  billed_cost_usd: number;
}

export interface AiProxyProviderError {
  success: false;
  code: string;
  message: string;
}

/**
 * `POST /ai-proxy/generate-text` real — governança de custo/token centralizada no CMSaaS (ADR
 * 0011 §6, add-on `ia_kb`). Sem `X-Signature` (só exigida em `/heartbeat`, ADR 0011 §5).
 *
 * Achado real da Fase 14 (doc 10 §3, revisão de segurança): diferente de `submitHeartbeat`
 * (roda num Schedule de fundo, deixa a exceção propagar de propósito para o retry do
 * `proxyActivities` do Temporal cuidar), esta função é chamada via `client.execute` (não
 * `client.start`) a partir de uma ação SÍNCRONA e interativa — o admin clica "Testar chamada
 * de IA governada" e espera o resultado na hora (`BillingTemporalClientService`). Uma falha
 * de rede/TLS crua aqui (ex. o achado real desta fase: worker reiniciado sem
 * `NODE_EXTRA_CA_CERTS`, já corrigido na origem em `infra/temporal/package.json`) propagava
 * como exceção não tratada da Activity → Temporal reportava "Workflow execution failed", uma
 * mensagem genérica sem a causa real, exatamente o que a regra geral desta fase proíbe
 * (nunca deixar exceção de SDK/rede vazar sem tratamento). Try/catch aqui é defesa em
 * profundidade: mesmo com a causa raiz já corrigida, qualquer futura instabilidade de rede
 * até `saasmanager-01` agora vira um resultado estruturado (`success:false` com a mensagem
 * real), não mais um erro opaco.
 */
export async function callAiProxyGenerateText(
  opts: CmsaasClientOptions,
  input: AiProxyCallInput,
): Promise<{ status: number; data: AiProxyResult | AiProxyProviderError | { success: false; message: string } }> {
  let response: Response;
  try {
    response = await fetch(`${opts.baseUrl}/api/ai-proxy/generate-text`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify(input),
    });
  } catch (error) {
    return { status: 0, data: { success: false, message: `falha de rede ao chamar o CMSaaS: ${error instanceof Error ? error.message : String(error)}` } };
  }
  const data = (await response.json()) as AiProxyResult | AiProxyProviderError | { success: false; message: string };
  return { status: response.status, data };
}
