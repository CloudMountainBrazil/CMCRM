import { isWatchRenewalDue, msUntilNextRenewal, DEFAULT_RENEWAL_BUFFER_MS } from "spike-08-google-workspace/src/gmail/watchRenewal.js";
import { SUBSCRIPTION_RENEWAL_BUFFER_MS, MAX_SUBSCRIPTION_LIFETIME_MINUTES } from "../src/graph/subscriptions.js";

// Lógica pura (doc 06 §22 "renewal") — roda hoje, sem nenhuma credencial. A FUNÇÃO é importada
// diretamente do Spike 8 (não reimplementada — já desenhada genérica a qualquer expiração em
// epoch ms), mas o BUFFER passado é recalculado para o ciclo de vida bem mais curto de uma
// subscription do Graph (~2,94 dias) em vez do watch de 7 dias do Gmail.
const now = new Date("2026-08-05T12:00:00Z");
const expiresIn2h = now.getTime() + 2 * 60 * 60 * 1000;
const expiresIn2Days = now.getTime() + 2 * 24 * 60 * 60 * 1000;
const expiresAtMaxLifetime = now.getTime() + MAX_SUBSCRIPTION_LIFETIME_MINUTES * 60 * 1000;

console.log(`[prove-subscription-renewal-timing] buffer do Spike 8 (Google, ciclo de 7 dias): ${DEFAULT_RENEWAL_BUFFER_MS / (60 * 60 * 1000)}h`);
console.log(`[prove-subscription-renewal-timing] buffer recalculado para o Graph (ciclo de ~${(MAX_SUBSCRIPTION_LIFETIME_MINUTES / 60 / 24).toFixed(2)} dias): ${SUBSCRIPTION_RENEWAL_BUFFER_MS / (60 * 60 * 1000)}h`);
console.log(
  "[prove-subscription-renewal-timing] expira em 2h (dentro do buffer do Graph) — renovação devida:",
  isWatchRenewalDue(expiresIn2h, now, SUBSCRIPTION_RENEWAL_BUFFER_MS),
);
console.log(
  "[prove-subscription-renewal-timing] expira em 2 dias (fora do buffer do Graph) — renovação devida:",
  isWatchRenewalDue(expiresIn2Days, now, SUBSCRIPTION_RENEWAL_BUFFER_MS),
);
console.log(
  `[prove-subscription-renewal-timing] delay até renovar no teto máximo de vida (~2,94 dias): ${(msUntilNextRenewal(expiresAtMaxLifetime, now, SUBSCRIPTION_RENEWAL_BUFFER_MS) / (60 * 60 * 1000)).toFixed(2)}h`,
);
console.log(
  "[prove-subscription-renewal-timing] delay nunca negativo mesmo já vencido:",
  msUntilNextRenewal(now.getTime() - 1000, now, SUBSCRIPTION_RENEWAL_BUFFER_MS) === 0,
);
