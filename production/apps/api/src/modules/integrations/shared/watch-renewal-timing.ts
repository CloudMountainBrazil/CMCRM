/**
 * Portado tal qual de `prototype/packages/spike-08-google-workspace/src/gmail/watchRenewal.ts`
 * (ADR 0008 §4.2/§9) — lógica pura, sem chamada de rede, provada com 6 testes automatizados no
 * spike, reaproveitada aqui sem reescrita (doc 10 §2 item 3: nenhum framework novo quando um já
 * validado existe). Decide QUANDO renovar (`isWatchRenewalDue`) e calcula o delay até lá
 * (`msUntilNextRenewal`), com margem de segurança (`bufferMs`) para nunca deixar o
 * watch/subscription expirar de fato. Genérica a QUALQUER expiração em epoch ms — por isso
 * serve tanto ao watch do Gmail/Calendar (Google, buffer de 24h, ciclo de 7 dias) quanto à
 * subscription do Graph (Microsoft, buffer recalculado de 6h, ciclo de ~2,94 dias — ver
 * `microsoft/subscriptions.ts`, `SUBSCRIPTION_RENEWAL_BUFFER_MS`, ADR 0009 §4.3).
 */
export const DEFAULT_RENEWAL_BUFFER_MS = 24 * 60 * 60 * 1000;

export function isWatchRenewalDue(
  expirationEpochMs: number,
  now: Date = new Date(),
  bufferMs: number = DEFAULT_RENEWAL_BUFFER_MS,
): boolean {
  return now.getTime() >= expirationEpochMs - bufferMs;
}

export function msUntilNextRenewal(
  expirationEpochMs: number,
  now: Date = new Date(),
  bufferMs: number = DEFAULT_RENEWAL_BUFFER_MS,
): number {
  const renewAt = expirationEpochMs - bufferMs;
  return Math.max(0, renewAt - now.getTime());
}
