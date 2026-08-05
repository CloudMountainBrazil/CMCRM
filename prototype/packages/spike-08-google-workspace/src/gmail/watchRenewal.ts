/**
 * Doc 06 §22 "renovação (do watch/canal antes de expirar)". Lógica pura, sem chamada de rede —
 * decide QUANDO renovar, não COMO (isso é `watchMailbox`, que precisa de credencial real). Usa
 * uma margem de segurança (`bufferMs`) para nunca deixar o watch expirar de fato: se a
 * Activity/worker do Temporal cair perto da expiração, renovar exatamente no limite arriscaria
 * perder notificações no intervalo. Mesmo raciocínio de "nunca deixar o mecanismo de proteção
 * expirar por uma margem apertada" já aplicado ao timer de 7 dias do Spike 4 (ADR 0003).
 */
const DEFAULT_RENEWAL_BUFFER_MS = 24 * 60 * 60 * 1000; // 24h de margem antes da expiração real

export function isWatchRenewalDue(expirationEpochMs: number, now: Date = new Date(), bufferMs: number = DEFAULT_RENEWAL_BUFFER_MS): boolean {
  return now.getTime() >= expirationEpochMs - bufferMs;
}

/**
 * Calcula o delay (ms) até o próximo momento de renovação, para o workflow do Temporal dormir
 * até lá (`sleep`) em vez de fazer polling. Nunca retorna negativo — se já está vencido (ou
 * dentro da margem), retorna 0 (renovar agora).
 */
export function msUntilNextRenewal(expirationEpochMs: number, now: Date = new Date(), bufferMs: number = DEFAULT_RENEWAL_BUFFER_MS): number {
  const renewAt = expirationEpochMs - bufferMs;
  return Math.max(0, renewAt - now.getTime());
}

export { DEFAULT_RENEWAL_BUFFER_MS };
