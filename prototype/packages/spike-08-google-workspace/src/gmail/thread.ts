import type { SyncedMessage } from "./types.js";

export interface EmailThread {
  threadId: string;
  messages: SyncedMessage[];
  /** Ordenado por `internalDateMs` — a mensagem mais recente do thread, usada para exibição em
   * lista (mesmo padrão de "última mensagem" de qualquer inbox). */
  latestMessage: SyncedMessage;
}

/**
 * Doc 06 §22 "thread (agrupamento de conversa, não só mensagem solta)". Gmail já resolve
 * server-side qual mensagem pertence a qual `threadId` (inclusive por assunto/References/
 * In-Reply-To, algoritmo próprio do Gmail) — esta função não reimplementa esse algoritmo, só
 * agrupa o que a API já devolveu, na forma que o CRM precisa para renderizar uma conversa (lista
 * ordenada por thread, mensagens dentro do thread ordenadas cronologicamente).
 */
export function groupMessagesByThread(messages: readonly SyncedMessage[]): EmailThread[] {
  const byThread = new Map<string, SyncedMessage[]>();
  for (const message of messages) {
    const bucket = byThread.get(message.threadId) ?? [];
    bucket.push(message);
    byThread.set(message.threadId, bucket);
  }

  const threads: EmailThread[] = [];
  for (const [threadId, bucket] of byThread) {
    const sorted = [...bucket].sort((a, b) => a.internalDateMs - b.internalDateMs);
    const latestMessage = sorted[sorted.length - 1];
    if (!latestMessage) continue;
    threads.push({ threadId, messages: sorted, latestMessage });
  }

  return threads.sort((a, b) => b.latestMessage.internalDateMs - a.latestMessage.internalDateMs);
}
