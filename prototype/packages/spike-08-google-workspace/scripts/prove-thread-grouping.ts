import { groupMessagesByThread } from "../src/gmail/thread.js";
import type { SyncedMessage } from "../src/gmail/types.js";

// Lógica pura (doc 09 §3 "thread") — roda hoje, sem nenhuma credencial real.
const messages: SyncedMessage[] = [
  { gmailMessageId: "m1", threadId: "t-proposta-acme", internalDateMs: 1000, mailboxId: "mb-1" },
  { gmailMessageId: "m3", threadId: "t-proposta-acme", internalDateMs: 3000, mailboxId: "mb-1" },
  { gmailMessageId: "m2", threadId: "t-proposta-acme", internalDateMs: 2000, mailboxId: "mb-1" },
  { gmailMessageId: "m4", threadId: "t-suporte-beta", internalDateMs: 1500, mailboxId: "mb-1" },
];

const threads = groupMessagesByThread(messages);
console.log("[prove-thread-grouping] 2 threads distintos:", threads.length === 2);
console.log(
  "[prove-thread-grouping] mensagens do thread agrupadas em ordem cronológica (m1,m2,m3):",
  JSON.stringify(threads.find((t) => t.threadId === "t-proposta-acme")?.messages.map((m) => m.gmailMessageId)) === JSON.stringify(["m1", "m2", "m3"]),
);
console.log(
  "[prove-thread-grouping] thread mais recente primeiro na lista (t-proposta-acme antes de t-suporte-beta):",
  threads[0]?.threadId === "t-proposta-acme",
);
console.log("[prove-thread-grouping] latestMessage correto (m3):", threads.find((t) => t.threadId === "t-proposta-acme")?.latestMessage.gmailMessageId === "m3");
