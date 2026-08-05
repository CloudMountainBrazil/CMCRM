import "dotenv/config";
import { ApplicationFailure } from "@temporalio/activity";
import { GraphThrottledError } from "../graph/errors.js";
import { renewSubscription, toEpochMs, toExpirationDateTime, SUBSCRIPTION_RENEWAL_BUFFER_MS } from "../graph/subscriptions.js";

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Spike 9 bloqueado: variável de ambiente ausente (${key}). Nenhuma credencial real foi provisionada ainda.`);
  }
  return value;
}

/**
 * Doc 09 §3 "renovação" + "throttling". A chamada real de renovação acontece dentro de uma
 * Activity, nunca no workflow (sandbox determinístico, sem I/O de rede permitido — mesma
 * disciplina do Spike 5/7/8, ver `workflows.ts`). PENDENTE de execução real: precisa de um
 * access token real de uma subscription já criada, que só existe depois de um consentimento
 * real (`oauth/client.ts`) e de uma `createSubscription` real bem-sucedida.
 *
 * Doc 06 §22 "throttling" (achado real que NÃO existe no Spike 8/Google): se o Graph responder
 * 429/503 durante a renovação, `graphRequest` (`src/graph/httpClient.ts`) já lança
 * `GraphThrottledError` com o `Retry-After` exato devolvido pelo servidor. Em vez de deixar o
 * Temporal reentregar com o backoff exponencial genérico configurado em `workflows.ts` (correto
 * para falhas transitórias comuns, mas ERRADO aqui — reentregar antes do `Retry-After` só
 * estouraria o limite de novo, e reentregar muito depois desperdiça o primeiro slot livre),
 * a Activity converte para `ApplicationFailure` com `nextRetryDelay` explícito — o Temporal
 * SDK usa esse valor no lugar do backoff da política para a PRÓXIMA tentativa, mantendo o
 * número máximo de tentativas e o tempo total da política intactos. Confirmado suportado pela
 * versão pinada do SDK (`@temporalio/common@1.21.1`, `ApplicationFailureOptions.nextRetryDelay`).
 */
export async function renewSubscriptionActivity(subscriptionId: string, accessToken: string): Promise<number> {
  const newExpiration = Date.now() + 4230 * 60 * 1000 - SUBSCRIPTION_RENEWAL_BUFFER_MS;
  try {
    const subscription = await renewSubscription(accessToken, subscriptionId, toExpirationDateTime(newExpiration));
    return toEpochMs(subscription.expirationDateTime);
  } catch (error) {
    if (error instanceof GraphThrottledError) {
      throw ApplicationFailure.create({
        message: error.message,
        type: "GraphThrottled",
        nonRetryable: false,
        nextRetryDelay: error.retryAfterMs,
      });
    }
    throw error;
  }
}

/** Placeholder de obtenção de access token real via refresh token — PENDENTE de credencial real,
 * mesmo padrão de `renewGmailWatchActivity` no Spike 8 (lê de variável de ambiente em vez de um
 * repositório persistente por mailbox, simplificação deliberada de protótipo de validação). */
export function requireAccessTokenEnv(): string {
  return requireEnv("MS_GRAPH_ACCESS_TOKEN");
}
