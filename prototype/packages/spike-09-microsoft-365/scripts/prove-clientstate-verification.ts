import { verifyClientState } from "../src/graph/verifyClientState.js";

// Lógica pura (doc 06 §22 "subscriptions") — roda hoje, sem nenhuma credencial real. Reaproveita
// literalmente `verifyCalendarChannelToken` do Spike 8 (mesmo mecanismo: segredo compartilhado,
// comparação em tempo constante).
const expected = "synthetic-client-state-abc123";

console.log("[prove-clientstate-verification] clientState correto, aceito:", verifyClientState(expected, expected) === true);
console.log("[prove-clientstate-verification] clientState errado, rejeitado:", verifyClientState("outro-valor", expected) === false);
console.log("[prove-clientstate-verification] clientState ausente, rejeitado:", verifyClientState(undefined, expected) === false);
console.log("[prove-clientstate-verification] comprimento diferente, rejeitado:", verifyClientState("curto", expected) === false);
