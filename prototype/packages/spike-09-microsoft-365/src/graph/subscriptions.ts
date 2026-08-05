import { graphRequest } from "./httpClient.js";

export type GraphResource = "mail" | "calendar";

/** Doc 06 §22 "subscriptions" — Graph change notifications, equivalente ao `watch` do
 * Gmail/Calendar, mas mecanismo PRÓPRIO do Graph: um único endpoint (`POST /subscriptions`) para
 * qualquer recurso assinável, em vez de um verbo por recurso (`users.watch` vs `events.watch` no
 * Google, Spike 8). `changeType` cobre create/update/delete em uma única assinatura — o Gmail
 * não distingue tipos de mudança na assinatura em si (`historyTypes` filtra depois, na leitura do
 * history), e o Calendar do Google também não. */
export interface CreateSubscriptionInput {
  resource: GraphResource;
  changeType: "created" | "updated" | "deleted" | "created,updated,deleted";
  notificationUrl: string;
  /** Segredo compartilhado ecoado pelo Graph em toda notificação (`clientState` no corpo) —
   * mecanismo estruturalmente IGUAL ao `channelToken` do Calendar no Spike 8 (segredo escolhido
   * por nós, comparado em tempo constante, não uma assinatura criptográfica), por isso a
   * verificação é literalmente reaproveitada de `spike-08-google-workspace`, não reimplementada
   * (ver `verifyClientState.ts`). */
  clientState: string;
  /** ISO 8601 — diferente do Google, que devolve epoch ms (`expiration`), o Graph usa
   * `expirationDateTime` em ISO 8601 tanto na criação/renovação quanto na resposta. Convertido
   * para epoch ms na borda (`toEpochMs`) para poder reaproveitar `msUntilNextRenewal`/
   * `isWatchRenewalDue` do Spike 8 sem alterá-los. */
  expirationDateTime: string;
  /** Caminho do recurso Graph assinado — `/me/messages` (mailbox própria) ou
   * `/users/{upn}/messages` (caixa compartilhada, doc 06 §22 "shared mailbox"), resolvido por
   * `resolveMailboxResourcePath` (`src/mailbox/sharedMailboxPolicy.ts`), nunca montado ad-hoc
   * aqui — mantém a decisão de "qual caixa" em um único lugar testável sem credencial. */
  resourcePath: string;
}

export interface GraphSubscription {
  id: string;
  resource: string;
  changeType: string;
  notificationUrl: string;
  expirationDateTime: string;
  clientState: string;
}

/**
 * Doc 06 §22 "subscriptions". PENDENTE de execução real: precisa de um access token real
 * (delegado ou de aplicação, conforme `resourcePath`) e de `notificationUrl` alcançável
 * publicamente pelo Graph (mesma exigência de túnel HTTPS já registrada no Spike 8, ADR 0008
 * §4 — Graph, assim como Pub/Sub e o webhook do Calendar, não entrega notificação para um host
 * em rede privada).
 */
export async function createSubscription(accessToken: string, input: CreateSubscriptionInput): Promise<GraphSubscription> {
  return graphRequest<GraphSubscription>({
    accessToken,
    method: "POST",
    path: "/subscriptions",
    body: {
      changeType: input.changeType,
      notificationUrl: input.notificationUrl,
      resource: input.resourcePath,
      expirationDateTime: input.expirationDateTime,
      clientState: input.clientState,
    },
  });
}

/**
 * Doc 06 §22 "renewal" — diferente do Calendar do Google (que não tem "renovar", só "parar e
 * recriar canal", ADR 0008 §7), o Graph tem um verbo de renovação de verdade (`PATCH
 * /subscriptions/{id}` com um novo `expirationDateTime`) — mais parecido com o `users.watch` do
 * Gmail (que também é "chamar de novo", mas usando o MESMO endpoint de criação; aqui é um
 * endpoint distinto de update). PENDENTE de execução real pelo mesmo motivo de `createSubscription`.
 */
export async function renewSubscription(accessToken: string, subscriptionId: string, expirationDateTime: string): Promise<GraphSubscription> {
  return graphRequest<GraphSubscription>({
    accessToken,
    method: "PATCH",
    path: `/subscriptions/${subscriptionId}`,
    body: { expirationDateTime },
  });
}

export async function deleteSubscription(accessToken: string, subscriptionId: string): Promise<void> {
  await graphRequest<void>({ accessToken, method: "DELETE", path: `/subscriptions/${subscriptionId}` });
}

/** Lógica pura, sem I/O — o Graph devolve/aceita `expirationDateTime` em ISO 8601; as funções de
 * temporização reaproveitadas do Spike 8 (`watchRenewal.ts`) trabalham em epoch ms. Conversão
 * isolada aqui para não espalhar `Date.parse` pelo resto do código. */
export function toEpochMs(expirationDateTime: string): number {
  const parsed = Date.parse(expirationDateTime);
  if (Number.isNaN(parsed)) {
    throw new Error(`expirationDateTime inválido: ${expirationDateTime}`);
  }
  return parsed;
}

/** Inverso de `toEpochMs`, para construir o `expirationDateTime` do próximo `renewSubscription`. */
export function toExpirationDateTime(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

/**
 * Doc 06 §22 "subscriptions" — teto documentado pela Microsoft para `message`/`event`: no máximo
 * 4230 minutos (~2,94 dias) à frente do momento da criação/renovação, MUITO mais curto que o
 * teto fixo de 7 dias do watch do Gmail ou o prazo (não documentado como fixo) do Calendar do
 * Google. Não é um detalhe cosmético: a margem de segurança padrão de 24h reaproveitada de
 * `watchRenewal.ts` (`DEFAULT_RENEWAL_BUFFER_MS`) representa ~1/3 do ciclo de vida inteiro de uma
 * subscription do Graph — desproporcional ao que fazia sentido para um watch de 7 dias do Gmail.
 * `resolveSubscriptionRenewalBufferMs` documenta esse recálculo deliberado (ver
 * `prove:subscription-renewal-timing`), reaproveitando a FUNÇÃO de `watchRenewal.ts`, não a
 * CONSTANTE.
 */
export const MAX_SUBSCRIPTION_LIFETIME_MINUTES = 4230;

/** Buffer de segurança adaptado ao ciclo de vida bem mais curto do Graph — proporcionalmente
 * equivalente ao usado no Spike 8 (24h de 7 dias ≈ 14% do ciclo; aqui, 6h de ~2,94 dias ≈ 8,5%,
 * conservador o bastante mesmo com um ciclo tão mais curto). */
export const SUBSCRIPTION_RENEWAL_BUFFER_MS = 6 * 60 * 60 * 1000;
