import { decideSyncStrategy, reconcileMessageIds } from "../src/gmail/reconciliation.js";

// Lógica pura (doc 09 §3 "reconciliação") — roda hoje, sem nenhuma credencial real.
console.log(
  "[prove-reconciliation] historyId ainda válido, escolhe incremental:",
  decideSyncStrategy({ historyIdTooOld: false, consecutiveIncrementalFailures: 0 }) === "incremental",
);
console.log(
  "[prove-reconciliation] Gmail respondeu 404 (historyId velho), escolhe full-resync:",
  decideSyncStrategy({ historyIdTooOld: true, consecutiveIncrementalFailures: 0 }) === "full-resync",
);
console.log(
  "[prove-reconciliation] 3 falhas incrementais seguidas, escolhe full-resync por precaução:",
  decideSyncStrategy({ historyIdTooOld: false, consecutiveIncrementalFailures: 3 }) === "full-resync",
);

const local = ["msg-1", "msg-2", "msg-3"];
const server = ["msg-2", "msg-3", "msg-4"]; // msg-1 sumiu do servidor (deletada), msg-4 é nova
const diff = reconcileMessageIds(local, server);
console.log("[prove-reconciliation] mensagem nova detectada (msg-4):", diff.toAdd.length === 1 && diff.toAdd[0] === "msg-4");
console.log("[prove-reconciliation] mensagem removida detectada (msg-1):", diff.toRemove.length === 1 && diff.toRemove[0] === "msg-1");
