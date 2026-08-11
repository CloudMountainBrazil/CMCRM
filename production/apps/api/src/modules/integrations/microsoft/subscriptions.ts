import { graphRequest } from "./graph-client.js";

export type GraphResource = "mail" | "calendar";

export interface CreateSubscriptionInput {
  changeType: "created,updated,deleted";
  notificationUrl: string;
  clientState: string;
  expirationDateTime: string;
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
 * Portado de `spike-09-microsoft-365/src/graph/subscriptions.ts` (ADR 0009 §4.4/§7). O Graph
 * usa um único endpoint (`POST /subscriptions`) para qualquer recurso assinável — diferente do
 * Google, que usa um verbo por recurso (`users.watch` vs `events.watch`). PENDENTE de execução
 * real: precisa de access token real e de `notificationUrl` alcançável publicamente pelo Graph
 * (túnel HTTPS, mesma exigência do ADR 0008 §4).
 */
export async function createSubscription(
  accessToken: string,
  input: CreateSubscriptionInput,
): Promise<GraphSubscription> {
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

/** Diferente do Calendar do Google (que só "para e recria canal"), o Graph tem um verbo de renovação de verdade (`PATCH /subscriptions/{id}`). */
export async function renewSubscription(
  accessToken: string,
  subscriptionId: string,
  expirationDateTime: string,
): Promise<GraphSubscription> {
  return graphRequest<GraphSubscription>({
    accessToken,
    method: "PATCH",
    path: `/subscriptions/${subscriptionId}`,
    body: { expirationDateTime },
  });
}

export async function deleteSubscription(
  accessToken: string,
  subscriptionId: string,
): Promise<void> {
  await graphRequest<void>({
    accessToken,
    method: "DELETE",
    path: `/subscriptions/${subscriptionId}`,
  });
}

export function toEpochMs(expirationDateTime: string): number {
  const parsed = Date.parse(expirationDateTime);
  if (Number.isNaN(parsed)) throw new Error(`expirationDateTime inválido: ${expirationDateTime}`);
  return parsed;
}

export function toExpirationDateTime(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

/** Teto documentado pela Microsoft para `message`/`event`: no máximo 4230 min (~2,94 dias) à frente da criação/renovação — bem mais curto que o teto fixo de 7 dias do Gmail. */
export const MAX_SUBSCRIPTION_LIFETIME_MINUTES = 4230;

/** Buffer recalculado (não os 24h do Google) — proporcionalmente equivalente ao ciclo bem mais curto do Graph (ADR 0009 §4.3). */
export const SUBSCRIPTION_RENEWAL_BUFFER_MS = 6 * 60 * 60 * 1000;
