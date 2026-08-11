import { timingSafeEqual } from "node:crypto";

/**
 * Portado de `spike-08-google-workspace/src/calendar/verifyChannelToken.ts` (ADR 0008 §4.4) —
 * o `channelToken` do Calendar do Google e o `clientState` do Graph da Microsoft são
 * estruturalmente O MESMO mecanismo (ADR 0009 §4.4): um segredo compartilhado escolhido por
 * NÓS na criação do watch/subscription, ecoado de volta em toda notificação, comparado em
 * tempo constante — não uma assinatura criptográfica (diferente do Pub/Sub do Gmail, que usa
 * um JWT OIDC assinado pelo Google, `verify-push-token.ts`). Por ser o mesmo mecanismo nos dois
 * provedores, uma única função serve aos dois — mesmo espírito de reaproveitamento do
 * ADR 0009 §4.4 (lá, por import de workspace entre 2 pacotes de spike; aqui, dentro do mesmo
 * módulo de produção).
 */
export function verifySharedSecret(
  received: string | undefined,
  expected: string | undefined,
): boolean {
  if (!received || !expected) return false;
  const receivedBuf = Buffer.from(received);
  const expectedBuf = Buffer.from(expected);
  if (receivedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(receivedBuf, expectedBuf);
}
