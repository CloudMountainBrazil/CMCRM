/**
 * Doc 06 §22 "throttling" — critério que NÃO existe explicitamente no Spike 8/Google (o Gmail e o
 * Calendar têm limites de quota, mas nenhum dos dois scripts do Spike 8 precisou tratar
 * throttling como um mecanismo de primeira classe). O Microsoft Graph aplica rate limiting
 * agressivo por tenant/aplicação e devolve `429 Too Many Requests` (ou, mais raramente,
 * `503 Service Unavailable` durante manutenção) SEMPRE com um header `Retry-After` (segundos) —
 * documentado pela própria Microsoft como obrigatório honrar literalmente, não estimar via
 * backoff genérico. `GraphThrottledError` carrega esse valor já convertido para ms, para que a
 * Activity do Temporal (`src/workflows/activities.ts`) possa repassá-lo como
 * `ApplicationFailure.nextRetryDelay` — ver `parseRetryAfterSeconds`.
 */
export class GraphThrottledError extends Error {
  readonly retryAfterMs: number;
  readonly statusCode: number;

  constructor(statusCode: number, retryAfterMs: number) {
    super(`Microsoft Graph throttled a requisição (HTTP ${statusCode}), Retry-After=${retryAfterMs}ms`);
    this.name = "GraphThrottledError";
    this.statusCode = statusCode;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Lógica pura, sem I/O — parseia o header `Retry-After` do Graph, que a especificação HTTP
 * permite vir em dois formatos: um número de segundos (o que o Graph sempre usa na prática) ou
 * uma data HTTP absoluta (`Retry-After: Wed, 21 Oct 2026 07:28:00 GMT`, previsto pela RFC mas
 * não observado em respostas reais do Graph — suportado aqui mesmo assim, por segurança).
 * Retorna `null` quando o header está ausente ou é ilegível, para o chamador decidir um fallback
 * (nunca assumir 0, que causaria retry imediato dentro do próprio limite que acabou de ser
 * estourado).
 */
export function parseRetryAfterSeconds(headerValue: string | null | undefined, now: Date = new Date()): number | null {
  if (!headerValue) return null;
  const asInteger = Number(headerValue);
  if (Number.isFinite(asInteger) && asInteger >= 0) {
    return asInteger;
  }
  const asDate = Date.parse(headerValue);
  if (!Number.isNaN(asDate)) {
    return Math.max(0, Math.ceil((asDate - now.getTime()) / 1000));
  }
  return null;
}

/** Doc 06 §22 "throttling" — fallback quando o Graph devolve 429/503 sem `Retry-After` legível
 * (não deveria acontecer segundo a documentação, mas o código não deve assumir isso silenciosamente
 * nem fazer retry imediato). Valor conservador, não configurável por env — decisão de protótipo. */
export const DEFAULT_THROTTLE_RETRY_SECONDS = 30;
