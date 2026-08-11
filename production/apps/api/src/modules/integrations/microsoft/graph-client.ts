import {
  GraphThrottledError,
  parseRetryAfterSeconds,
  DEFAULT_THROTTLE_RETRY_SECONDS,
} from "./graph-errors.js";

const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";

export interface GraphRequestOptions {
  accessToken: string;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  path?: string;
  absoluteUrl?: string;
}

/**
 * Portado de `spike-09-microsoft-365/src/graph/httpClient.ts` (ADR 0009 §4.8/§11).
 * Deliberadamente sem o SDK oficial `@microsoft/microsoft-graph-client` — as chamadas deste
 * módulo (subscriptions/delta) são poucas e uniformes o bastante para não justificar a
 * dependência extra, mesma decisão de custo/benefício do WhatsApp Cloud API (`fetch` puro,
 * Fase 5). Todo `429`/`503` vira `GraphThrottledError` aqui, no único lugar que fala HTTP com
 * o Graph — nenhum chamador precisa tratar throttling individualmente.
 */
export async function graphRequest<T>(options: GraphRequestOptions): Promise<T> {
  if (!options.absoluteUrl && !options.path) {
    throw new Error("graphRequest exige `path` ou `absoluteUrl`.");
  }
  const target = options.absoluteUrl ?? `${GRAPH_BASE_URL}${options.path}`;
  const response = await fetch(target, {
    method: options.method ?? "GET",
    headers: { Authorization: `Bearer ${options.accessToken}`, "Content-Type": "application/json" },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 429 || response.status === 503) {
    const retryAfterSeconds =
      parseRetryAfterSeconds(response.headers.get("retry-after")) ?? DEFAULT_THROTTLE_RETRY_SECONDS;
    throw new GraphThrottledError(response.status, retryAfterSeconds * 1000);
  }
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw new Error(`Microsoft Graph respondeu ${response.status}: ${bodyText}`);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
