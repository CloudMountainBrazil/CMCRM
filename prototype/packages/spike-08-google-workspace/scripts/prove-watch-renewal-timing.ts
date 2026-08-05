import { isWatchRenewalDue, msUntilNextRenewal, DEFAULT_RENEWAL_BUFFER_MS } from "../src/gmail/watchRenewal.js";

// Lógica pura (doc 09 §3 "renovação") — roda hoje, sem nenhuma credencial. Mesmo cálculo é
// reaproveitado pelo watch do Calendar (expiration no mesmo formato epoch ms), ver ADR 0008 §5.
const now = new Date("2026-08-05T12:00:00Z");
const expiresIn30Min = now.getTime() + 30 * 60 * 1000;
const expiresIn3Days = now.getTime() + 3 * 24 * 60 * 60 * 1000;
const expiresIn10Days = now.getTime() + 10 * 24 * 60 * 60 * 1000;

console.log(`[prove-watch-renewal-timing] margem de segurança configurada: ${DEFAULT_RENEWAL_BUFFER_MS / (60 * 60 * 1000)}h`);
console.log("[prove-watch-renewal-timing] expira em 30min (dentro da margem de 24h) — renovação devida:", isWatchRenewalDue(expiresIn30Min, now));
console.log("[prove-watch-renewal-timing] expira em 3 dias (fora da margem) — renovação devida:", isWatchRenewalDue(expiresIn3Days, now));
console.log(
  `[prove-watch-renewal-timing] delay até renovar (expira em 10 dias): ${(msUntilNextRenewal(expiresIn10Days, now) / (24 * 60 * 60 * 1000)).toFixed(2)} dias`,
);
console.log("[prove-watch-renewal-timing] delay nunca negativo mesmo já vencido:", msUntilNextRenewal(now.getTime() - 1000, now) === 0);
