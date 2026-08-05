import { verifyCalendarChannelToken } from "spike-08-google-workspace/src/calendar/verifyChannelToken.js";

/**
 * Doc 06 §22 "subscriptions" (autenticação da notificação). O `clientState` do Graph é
 * estruturalmente O MESMO mecanismo que o `channelToken` do Calendar do Google (Spike 8,
 * `spike-08-google-workspace/src/calendar/verifyChannelToken.ts`): um segredo compartilhado
 * escolhido por NÓS na criação da assinatura, ecoado de volta em todo payload de notificação —
 * não uma assinatura criptográfica (diferente do Pub/Sub do Gmail, que usa um JWT OIDC assinado
 * pelo Google). Como o mecanismo é idêntico (comparação em tempo constante de uma string), a
 * verificação é reaproveitada por IMPORT direto do pacote de workspace do Spike 8, não
 * reimplementada — mesmo espírito de reaproveitamento do `watchRenewal.ts` e do
 * `retentionPolicy.ts` (ver `src/privacy/retentionPolicy.ts` deste spike), só que aqui o
 * reaproveitamento é de uma função inteira, não só do padrão.
 */
export function verifyClientState(receivedClientState: string | undefined, expectedClientState: string): boolean {
  return verifyCalendarChannelToken(receivedClientState, expectedClientState);
}
