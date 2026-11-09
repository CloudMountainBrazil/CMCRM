import { createHmac } from "node:crypto";
import * as http from "node:http";
import * as https from "node:https";
import { resolvePublicHost, UnsafeHostError } from "integrations-security";

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Cliente da ação
 * `chamar_webhook` — as 4 garantias exigidas pelo desenho, nenhuma delas opcional:
 *
 * 1. Resolve o host UMA VEZ (`resolvePublicHost`, mesmo guard anti-SSRF/anti-DNS-rebinding já
 *    usado por `custom-email-client.ts`/`digest-email.ts`) e conecta no IP JÁ VALIDADO — nunca
 *    no hostname de novo (reabriria a janela de rebinding entre validar e conectar). O cabeçalho
 *    `Host`/SNI (`servername`) continua sendo o hostname ORIGINAL, para TLS com certificado por
 *    nome continuar validando contra um host público legítimo.
 * 2. Usa `http.request`/`https.request` DIRETO (nunca `fetch`): por padrão eles NÃO seguem
 *    redirect — um 3xx é devolvido como resposta final, nunca uma segunda requisição contra
 *    `Location` (que poderia apontar para rede interna, contornando o host-guard do passo 1).
 * 3. Timeout curto + poucas tentativas, e SÓ em falha de rede/timeout (nunca em resposta HTTP,
 *    mesmo 4xx/5xx — isso é falha do destino, não transiente, e deve só reportar o status).
 * 4. Corpo assinado HMAC-SHA256 (`X-Cmcrm-Signature: sha256=<hex>`) com o segredo da regra —
 *    convenção própria (sem especificação de terceiro a seguir aqui, mesma nota de
 *    `verify-readai-signature.ts`).
 *
 * `sendToResolvedIp` separa a MECÂNICA de conexão/assinatura (passo 2 e 4) do host-guard
 * (passo 1) de propósito — é o que permite `webhook-client.spec.ts` provar "redirect nunca
 * seguido"/"assinatura confere" contra um servidor de teste real em loopback, sem precisar
 * reabrir ou contornar o host-guard (que já é provado, isolado, pelo teste de
 * `sendWebhook` contra endereço interno). `sendWebhook` é o único caminho exposto ao
 * executor de produção (`actions.ts`) — `sendToResolvedIp` nunca é chamado por produção sem
 * passar primeiro por `resolvePublicHost`.
 */
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = 250;

export interface WebhookCallResult {
  statusCode: number;
  durationMs: number;
  bodySnippet: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function performRequest(parsed: URL, resolvedIp: string, body: string, signature: string) {
  return new Promise<WebhookCallResult>((resolve, reject) => {
    const isHttps = parsed.protocol === "https:";
    const transport = isHttps ? https : http;
    const startedAt = Date.now();
    const req = transport.request(
      {
        host: resolvedIp,
        port: parsed.port ? Number(parsed.port) : isHttps ? 443 : 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "x-cmcrm-signature": `sha256=${signature}`,
          host: parsed.host,
        },
        // SNI continua contra o hostname original — a conexão TCP vai para `resolvedIp`.
        servername: isHttps ? parsed.hostname : undefined,
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          // Redirect manual: um 3xx aqui é o resultado FINAL — nunca uma segunda requisição
          // contra `Location`.
          resolve({
            statusCode: res.statusCode ?? 0,
            durationMs: Date.now() - startedAt,
            bodySnippet: Buffer.concat(chunks).toString("utf8").slice(0, 500),
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("tempo esgotado ao chamar o webhook")));
    req.on("error", (err) => reject(err));
    req.write(body);
    req.end();
  });
}

/**
 * Assina e envia UMA tentativa contra um IP JÁ RESOLVIDO/validado — sem retry, sem chamar
 * `resolvePublicHost`. Exportado para teste (ver docstring do arquivo); produção só chega
 * aqui através de `sendWebhook`.
 */
export function sendToResolvedIp(
  parsed: URL,
  resolvedIp: string,
  secret: string,
  payload: Record<string, unknown>,
): Promise<WebhookCallResult> {
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  return performRequest(parsed, resolvedIp, body, signature);
}

export async function sendWebhook(
  rawUrl: string,
  secret: string,
  payload: Record<string, unknown>,
): Promise<WebhookCallResult> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("url do webhook deve ser http ou https");
  }
  let resolvedIp: string;
  try {
    resolvedIp = await resolvePublicHost(parsed.hostname);
  } catch (err) {
    throw new Error(
      err instanceof UnsafeHostError ? err.message : "host do webhook não permitido.",
    );
  }

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await sendToResolvedIp(parsed, resolvedIp, secret, payload);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < MAX_ATTEMPTS) await sleep(RETRY_BACKOFF_MS * attempt);
    }
  }
  throw lastError ?? new Error("falha desconhecida ao chamar o webhook");
}
