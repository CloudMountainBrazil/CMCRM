import type { SyncedMessage } from "./types.js";

export interface DedupeResult {
  unique: SyncedMessage[];
  duplicateCount: number;
  /** IDs que apareceram em mais de uma fonte (ex.: sync incremental E reconciliação) — útil para
   * auditoria/observabilidade, não é um erro em si. */
  duplicateGmailMessageIds: string[];
}

/**
 * Doc 06 §22 "deduplicação (mesma mensagem não duplicada entre sync incremental e
 * reconciliação)". Lógica pura — chave primária é `gmailMessageId` (único por mensagem dentro de
 * uma mailbox, garantido pela própria API do Gmail), não `Message-ID` de RFC 5322 (que pode faltar
 * ou ser malformado). Cenário real que este spike precisa cobrir: `listHistorySince` (sync
 * incremental) e `listAllMessageIds` (fallback de reconciliação, ver `reconciliation.ts`) podem
 * devolver a mesma mensagem quando um resync completo acontece logo após um ciclo incremental —
 * a função precisa produzir o mesmo resultado final independente de quantas vezes uma mensagem
 * aparece nas fontes combinadas.
 */
export function dedupeMessages(sources: readonly SyncedMessage[][]): DedupeResult {
  const byId = new Map<string, SyncedMessage>();
  const seenCount = new Map<string, number>();

  for (const source of sources) {
    for (const message of source) {
      seenCount.set(message.gmailMessageId, (seenCount.get(message.gmailMessageId) ?? 0) + 1);
      const existing = byId.get(message.gmailMessageId);
      // Mantém a versão mais rica (com internetMessageId) se uma fonte tiver e outra não —
      // history.list e messages.list podem devolver metadados parciais diferentes.
      if (!existing || (!existing.internetMessageId && message.internetMessageId)) {
        byId.set(message.gmailMessageId, message);
      }
    }
  }

  const duplicateGmailMessageIds = [...seenCount.entries()].filter(([, count]) => count > 1).map(([id]) => id);

  return {
    unique: [...byId.values()],
    duplicateCount: duplicateGmailMessageIds.reduce((total, id) => total + (seenCount.get(id) ?? 0) - 1, 0),
    duplicateGmailMessageIds,
  };
}

/**
 * Segundo nível de dedup, fora do escopo estrito do critério "sync incremental vs reconciliação"
 * mas registrado como achado real de engenharia: se o modelo híbrido de número (doc 01 §12.1,
 * já aplicado ao WhatsApp no Spike 7) alcançar e-mail no futuro — duas mailboxes conectadas
 * recebendo a mesma mensagem (ex.: e-mail em cópia para o vendedor E para um alias de equipe) —
 * `gmailMessageId` sozinho NÃO detecta a duplicata, porque cada mailbox atribui seu próprio ID.
 * `internetMessageId` é o que unifica nesse caso. Função separada e não usada por padrão em
 * `dedupeMessages` (que continua correta para o caso de uma única mailbox) — trabalho futuro
 * documentado, não uma lacuna silenciosa.
 */
export function findCrossMailboxDuplicates(messages: readonly SyncedMessage[]): Map<string, SyncedMessage[]> {
  const byInternetId = new Map<string, SyncedMessage[]>();
  for (const message of messages) {
    if (!message.internetMessageId) continue;
    const bucket = byInternetId.get(message.internetMessageId) ?? [];
    bucket.push(message);
    byInternetId.set(message.internetMessageId, bucket);
  }
  for (const [key, bucket] of byInternetId) {
    if (bucket.length < 2) byInternetId.delete(key);
  }
  return byInternetId;
}
