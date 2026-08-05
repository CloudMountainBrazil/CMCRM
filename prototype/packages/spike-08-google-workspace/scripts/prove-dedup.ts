import { dedupeMessages, findCrossMailboxDuplicates } from "../src/gmail/dedup.js";
import type { SyncedMessage } from "../src/gmail/types.js";

// Lógica pura (doc 09 §3 "deduplicação") — roda hoje, sem nenhuma credencial real.
const fromIncrementalSync: SyncedMessage[] = [
  { gmailMessageId: "msg-1", threadId: "t-1", internetMessageId: "<a@example.com>", internalDateMs: 1000, mailboxId: "mb-1" },
  { gmailMessageId: "msg-2", threadId: "t-1", internalDateMs: 2000, mailboxId: "mb-1" },
];

// Cenário real do critério: um resync completo de reconciliação (após gap/erro) devolve as
// mesmas mensagens que o sync incremental já tinha trazido, mais uma nova.
const fromReconciliationResync: SyncedMessage[] = [
  { gmailMessageId: "msg-1", threadId: "t-1", internetMessageId: "<a@example.com>", internalDateMs: 1000, mailboxId: "mb-1" },
  { gmailMessageId: "msg-2", threadId: "t-1", internetMessageId: "<b@example.com>", internalDateMs: 2000, mailboxId: "mb-1" },
  { gmailMessageId: "msg-3", threadId: "t-2", internalDateMs: 3000, mailboxId: "mb-1" },
];

const result = dedupeMessages([fromIncrementalSync, fromReconciliationResync]);
console.log("[prove-dedup] total único (esperado 3):", result.unique.length === 3);
console.log("[prove-dedup] contagem de duplicatas (esperado 2):", result.duplicateCount === 2);
console.log("[prove-dedup] msg-2 mantém a versão mais rica (com internetMessageId):", result.unique.find((m) => m.gmailMessageId === "msg-2")?.internetMessageId === "<b@example.com>");

const crossMailbox: SyncedMessage[] = [
  { gmailMessageId: "mbA-msg-9", threadId: "tA", internetMessageId: "<shared@example.com>", internalDateMs: 5000, mailboxId: "mb-A" },
  { gmailMessageId: "mbB-msg-9", threadId: "tB", internetMessageId: "<shared@example.com>", internalDateMs: 5000, mailboxId: "mb-B" },
];
const crossDuplicates = findCrossMailboxDuplicates(crossMailbox);
console.log("[prove-dedup] duplicata cross-mailbox detectada via Message-ID (trabalho futuro documentado, ADR 0008 §5):", crossDuplicates.size === 1);
