import { parseRetryAfterSeconds, DEFAULT_THROTTLE_RETRY_SECONDS } from "../src/graph/errors.js";

// Lógica pura (doc 06 §22 "throttling" — critério que NÃO existe explicitamente no Spike 8/
// Google) — roda hoje, sem nenhuma credencial real.
console.log("[prove-throttling-retry-after] Retry-After em segundos (formato real do Graph):", parseRetryAfterSeconds("30") === 30);
console.log("[prove-throttling-retry-after] Retry-After em zero é válido (não é 'ausente'):", parseRetryAfterSeconds("0") === 0);

const now = new Date("2026-08-05T12:00:00Z");
const httpDate = "Wed, 05 Aug 2026 12:00:45 GMT";
console.log("[prove-throttling-retry-after] Retry-After como data HTTP absoluta (previsto pela RFC, não observado no Graph na prática):", parseRetryAfterSeconds(httpDate, now) === 45);

console.log("[prove-throttling-retry-after] header ausente → null (chamador decide fallback, nunca assume 0):", parseRetryAfterSeconds(undefined) === null);
console.log("[prove-throttling-retry-after] header ilegível → null:", parseRetryAfterSeconds("nao-e-um-numero-nem-uma-data") === null);
console.log(`[prove-throttling-retry-after] fallback conservador quando ilegível: ${DEFAULT_THROTTLE_RETRY_SECONDS}s (não 0 — nunca retry imediato dentro do limite estourado)`);
