import { timingSafeEqual } from "node:crypto";

/**
 * Doc 06 §22 "watch" (calendar) — autenticação do webhook do Calendar. Diferente do Pub/Sub do
 * Gmail (token OIDC assinado pelo Google, verificado contra a chave pública do Google — ver
 * `src/pubsub/verifyPushToken.ts`), o Calendar só reenvia de volta o `token` que NÓS demos na
 * criação do canal (`watchCalendar`, `requestBody.token`). Não é uma assinatura — é um segredo
 * compartilhado simples, comparado em tempo constante para não vazar informação por timing (o
 * mesmo cuidado usado na verificação HMAC do Spike 7, `verifySignature.ts`, ainda que o mecanismo
 * de origem seja diferente). Lógica pura, testável sem nenhuma credencial real.
 */
export function verifyCalendarChannelToken(receivedToken: string | undefined, expectedToken: string): boolean {
  if (!receivedToken || !expectedToken) return false;
  const received = Buffer.from(receivedToken);
  const expected = Buffer.from(expectedToken);
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}
