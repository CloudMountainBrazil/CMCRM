import { ConfidentialClientApplication, type Configuration } from "@azure/msal-node";

const AUTHORITY_HOST = "https://login.microsoftonline.com";
const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";
const DELEGATED_SCOPES = ["offline_access", "openid", "profile", "Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite"];

/**
 * Duplicado deliberadamente de `apps/api/src/modules/integrations/microsoft/{oauth-client,
 * graph-client,graph-errors,subscriptions}.ts` — mesmo motivo de `google-adapter.ts` (2
 * processos independentemente deployáveis). Só o subconjunto necessário para a Activity de
 * renovação (refresh de token + criar/renovar subscription).
 */
export interface MicrosoftOAuthEnvConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function loadMicrosoftOAuthEnvConfig(): MicrosoftOAuthEnvConfig {
  const clientId = process.env.MS_OAUTH_CLIENT_ID;
  const clientSecret = process.env.MS_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.MS_OAUTH_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("Microsoft 365 não configurado: MS_OAUTH_CLIENT_ID/MS_OAUTH_CLIENT_SECRET/MS_OAUTH_REDIRECT_URI ausentes (ADR 0009).");
  }
  return { clientId, clientSecret, redirectUri };
}

export function createMicrosoftConfidentialClient(config: MicrosoftOAuthEnvConfig, tenantId: string): ConfidentialClientApplication {
  const msalConfig: Configuration = { auth: { clientId: config.clientId, authority: `${AUTHORITY_HOST}/${tenantId}`, clientSecret: config.clientSecret } };
  return new ConfidentialClientApplication(msalConfig);
}

/** Renova o access token a partir do refresh token persistido (extraído do cache MSAL no momento do connect, `apps/api/.../microsoft/oauth-client.ts`, `extractRefreshTokenFromCache`). */
export async function refreshMicrosoftAccessToken(client: ConfidentialClientApplication, refreshToken: string): Promise<{ accessToken: string }> {
  const result = await client.acquireTokenByRefreshToken({ refreshToken, scopes: DELEGATED_SCOPES });
  if (!result?.accessToken) throw new Error("Microsoft não devolveu access token na renovação via refresh token.");
  return { accessToken: result.accessToken };
}

/** Doc 06 §22 "throttling" (ADR 0009 §4.8) — Graph aplica rate limiting agressivo e devolve `Retry-After` sempre em `429`/`503`. */
export class GraphThrottledError extends Error {
  readonly retryAfterMs: number;
  constructor(statusCode: number, retryAfterMs: number) {
    super(`Microsoft Graph throttled a requisição (HTTP ${statusCode}), Retry-After=${retryAfterMs}ms`);
    this.name = "GraphThrottledError";
    this.retryAfterMs = retryAfterMs;
  }
}

function parseRetryAfterSeconds(headerValue: string | null): number {
  if (!headerValue) return 30;
  const asInteger = Number(headerValue);
  if (Number.isFinite(asInteger) && asInteger >= 0) return asInteger;
  const asDate = Date.parse(headerValue);
  if (!Number.isNaN(asDate)) return Math.max(0, Math.ceil((asDate - Date.now()) / 1000));
  return 30;
}

async function graphRequest<T>(accessToken: string, method: "POST" | "PATCH", path: string, body: unknown): Promise<T> {
  const response = await fetch(`${GRAPH_BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 429 || response.status === 503) {
    throw new GraphThrottledError(response.status, parseRetryAfterSeconds(response.headers.get("retry-after")) * 1000);
  }
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw new Error(`Microsoft Graph respondeu ${response.status}: ${bodyText}`);
  }
  return (await response.json()) as T;
}

export interface GraphSubscriptionResult {
  id: string;
  expirationDateTime: string;
}

/** Teto documentado pela Microsoft: no máximo 4230 min (~2,94 dias) à frente da criação/renovação (ADR 0009 §4.3). */
export const MAX_SUBSCRIPTION_LIFETIME_MINUTES = 4230;
export const SUBSCRIPTION_RENEWAL_BUFFER_MS = 6 * 60 * 60 * 1000;

export async function createGraphSubscription(accessToken: string, resourcePath: string, notificationUrl: string, clientState: string): Promise<GraphSubscriptionResult> {
  const expirationDateTime = new Date(Date.now() + MAX_SUBSCRIPTION_LIFETIME_MINUTES * 60_000).toISOString();
  return graphRequest<GraphSubscriptionResult>(accessToken, "POST", "/subscriptions", {
    changeType: "created,updated,deleted",
    notificationUrl,
    resource: resourcePath,
    expirationDateTime,
    clientState,
  });
}

export async function renewGraphSubscription(accessToken: string, subscriptionId: string): Promise<GraphSubscriptionResult> {
  const expirationDateTime = new Date(Date.now() + MAX_SUBSCRIPTION_LIFETIME_MINUTES * 60_000).toISOString();
  return graphRequest<GraphSubscriptionResult>(accessToken, "PATCH", `/subscriptions/${subscriptionId}`, { expirationDateTime });
}

/** Chamada real mínima (GET) usada pela Activity de ingestão como prova de token válido — `/delta` real com paginação/`@odata.deltaLink` persistido (ADR 0009 §4.5, sincronização incremental) fica PENDENTE de uma credencial real. */
export async function graphGetDelta(accessToken: string, path: string): Promise<unknown> {
  const response = await fetch(`${GRAPH_BASE_URL}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 429 || response.status === 503) {
    throw new GraphThrottledError(response.status, parseRetryAfterSeconds(response.headers.get("retry-after")) * 1000);
  }
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw new Error(`Microsoft Graph respondeu ${response.status}: ${bodyText}`);
  }
  return response.json();
}
