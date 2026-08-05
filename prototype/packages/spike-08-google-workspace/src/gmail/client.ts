import { google, type gmail_v1 } from "googleapis";
import type { OAuth2Client } from "../oauth/client.js";

export function createGmailClient(auth: OAuth2Client): gmail_v1.Gmail {
  return google.gmail({ version: "v1", auth });
}

export interface WatchResult {
  historyId: string;
  /** Epoch ms — Gmail devolve como string epoch ms, não ISO. Watch expira em no máximo 7 dias
   * (documentado pelo Google), independente do que for pedido. */
  expiration: number;
}

/**
 * Doc 06 §22 "watch" + "Pub/Sub". Registra o watch da caixa no tópico Pub/Sub — é o que faz o
 * Gmail publicar uma notificação no tópico a cada mudança na caixa (mensagem nova, label
 * alterada). PENDENTE de execução real: precisa de um tópico Pub/Sub real com
 * `gmail-api-push@system.gserviceaccount.com` autorizado como publicador (ver README.md).
 */
export async function watchMailbox(gmail: gmail_v1.Gmail, options: { topicName: string; labelIds?: string[] }): Promise<WatchResult> {
  const response = await gmail.users.watch({
    userId: "me",
    requestBody: {
      topicName: options.topicName,
      labelIds: options.labelIds ?? ["INBOX"],
      labelFilterBehavior: "include",
    },
  });
  if (!response.data.historyId || !response.data.expiration) {
    throw new Error("Resposta de watch sem historyId/expiration — contrato inesperado da API.");
  }
  return { historyId: response.data.historyId, expiration: Number(response.data.expiration) };
}

/** Doc 06 §22 "watch" — encerra o watch ativo (usado ao desativar a integração de um usuário). */
export async function stopWatchingMailbox(gmail: gmail_v1.Gmail): Promise<void> {
  await gmail.users.stop({ userId: "me" });
}

export interface HistoryPage {
  historyRecords: gmail_v1.Schema$History[];
  nextPageToken?: string;
  /** Só vem preenchido quando o Gmail respondeu 404 (historyId velho demais) — sinal para
   * `decideSyncStrategy` (src/gmail/reconciliation.ts) cair para full-resync. */
  historyIdTooOld?: boolean;
}

/**
 * Doc 06 §22 "history" — sincronização incremental sem reler a caixa inteira. Gmail garante manter
 * o histórico por tempo limitado (não documentado como um número fixo de dias pelo Google,
 * varia); passado esse prazo, a chamada retorna 404 e a única saída é resync completo (ver
 * `decideSyncStrategy`). PENDENTE de execução real: precisa de um `startHistoryId` real, que só
 * existe depois de um `watchMailbox` ou `users.getProfile` reais.
 */
export async function listHistorySince(gmail: gmail_v1.Gmail, startHistoryId: string, pageToken?: string): Promise<HistoryPage> {
  try {
    const response = await gmail.users.history.list({
      userId: "me",
      startHistoryId,
      pageToken,
      historyTypes: ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"],
    });
    return {
      historyRecords: response.data.history ?? [],
      nextPageToken: response.data.nextPageToken ?? undefined,
    };
  } catch (error) {
    const status = (error as { code?: number; response?: { status?: number } }).code ?? (error as { response?: { status?: number } }).response?.status;
    if (status === 404) {
      return { historyRecords: [], historyIdTooOld: true };
    }
    throw error;
  }
}

/** Doc 06 §22 "thread" indiretamente — busca a mensagem completa para extrair Message-ID/References. */
export async function getMessage(gmail: gmail_v1.Gmail, messageId: string): Promise<gmail_v1.Schema$Message> {
  const response = await gmail.users.messages.get({ userId: "me", id: messageId, format: "metadata", metadataHeaders: ["Message-ID", "References", "In-Reply-To"] });
  return response.data;
}

/** Doc 06 §22 "history" fallback — listagem completa, usada só no full-resync (ver reconciliation.ts). */
export async function listAllMessageIds(gmail: gmail_v1.Gmail, pageToken?: string): Promise<{ ids: string[]; nextPageToken?: string }> {
  const response = await gmail.users.messages.list({ userId: "me", labelIds: ["INBOX"], pageToken, maxResults: 500 });
  return {
    ids: (response.data.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id)),
    nextPageToken: response.data.nextPageToken ?? undefined,
  };
}
