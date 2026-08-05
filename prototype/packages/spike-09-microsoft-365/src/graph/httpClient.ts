import { GraphThrottledError, parseRetryAfterSeconds, DEFAULT_THROTTLE_RETRY_SECONDS } from "./errors.js";

const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";

export interface GraphRequestOptions {
  accessToken: string;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  /** Caminho relativo (ex.: `/me/messages`). Mutuamente exclusivo com `absoluteUrl`. */
  path?: string;
  /** Permite passar uma URL absoluta (ex.: `@odata.nextLink`/`@odata.deltaLink` de uma página de
   * delta anterior) em vez de montar a partir de `path` — o Graph devolve essas duas como URLs
   * completas e prontas para reuso, não como tokens opacos para recompor manualmente. */
  absoluteUrl?: string;
}

/**
 * Cliente HTTP fino sobre o Microsoft Graph — deliberadamente sem o SDK oficial
 * `@microsoft/microsoft-graph-client`: ao contrário do OAuth (onde `@azure/msal-node` é o
 * caminho oficial e não há razão para reimplementar), as chamadas REST deste spike (mail,
 * calendar, subscriptions, delta) são poucas e uniformes o bastante para não justificar a
 * dependência extra — mesma decisão de custo/benefício já tomada implicitamente no Spike 7
 * (WhatsApp Cloud API chamada via `fetch` puro, não um SDK de terceiros). Doc 06 §22
 * "throttling": todo 429/503 vira `GraphThrottledError` aqui, no único lugar que realmente fala
 * HTTP com o Graph — nenhum chamador (mail/calendar/subscriptions/delta) precisa saber tratar
 * throttling individualmente.
 */
export async function graphRequest<T>(options: GraphRequestOptions): Promise<T> {
  if (!options.absoluteUrl && !options.path) {
    throw new Error("graphRequest exige `path` ou `absoluteUrl`.");
  }
  const target = options.absoluteUrl ?? `${GRAPH_BASE_URL}${options.path}`;
  const response = await fetch(target, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${options.accessToken}`,
      "Content-Type": "application/json",
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 429 || response.status === 503) {
    const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after")) ?? DEFAULT_THROTTLE_RETRY_SECONDS;
    throw new GraphThrottledError(response.status, retryAfterSeconds * 1000);
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw new Error(`Microsoft Graph respondeu ${response.status}: ${bodyText}`);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function graphUrl(path: string): string {
  return `${GRAPH_BASE_URL}${path}`;
}
