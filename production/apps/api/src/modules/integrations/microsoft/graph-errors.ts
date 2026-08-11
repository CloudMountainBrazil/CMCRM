/**
 * Portado de `spike-09-microsoft-365/src/graph/errors.ts` (ADR 0009 §4.8/§9). O Microsoft
 * Graph aplica rate limiting agressivo por tenant/aplicação e devolve `429`/`503` SEMPRE com um
 * header `Retry-After` (segundos) — documentado pela Microsoft como obrigatório honrar
 * literalmente, não estimar via backoff genérico. `GraphThrottledError` carrega esse valor já
 * convertido para ms, para a Activity do Temporal repassá-lo como
 * `ApplicationFailure.nextRetryDelay` (`infra/temporal/src/integrations/microsoft-renewal.ts`).
 */
export class GraphThrottledError extends Error {
  readonly retryAfterMs: number;
  readonly statusCode: number;

  constructor(statusCode: number, retryAfterMs: number) {
    super(
      `Microsoft Graph throttled a requisição (HTTP ${statusCode}), Retry-After=${retryAfterMs}ms`,
    );
    this.name = "GraphThrottledError";
    this.statusCode = statusCode;
    this.retryAfterMs = retryAfterMs;
  }
}

export function parseRetryAfterSeconds(
  headerValue: string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!headerValue) return null;
  const asInteger = Number(headerValue);
  if (Number.isFinite(asInteger) && asInteger >= 0) return asInteger;
  const asDate = Date.parse(headerValue);
  if (!Number.isNaN(asDate)) return Math.max(0, Math.ceil((asDate - now.getTime()) / 1000));
  return null;
}

export const DEFAULT_THROTTLE_RETRY_SECONDS = 30;
