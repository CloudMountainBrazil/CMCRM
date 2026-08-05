import { verifyCalendarChannelToken } from "../src/calendar/verifyChannelToken.js";

// Lógica pura (doc 09 §3 "watch" — calendar) — roda hoje, sem nenhuma credencial real.
const expected = "synthetic-channel-token-abc123";

console.log("[prove-calendar-channel-token] token correto, aceito:", verifyCalendarChannelToken(expected, expected) === true);
console.log("[prove-calendar-channel-token] token errado, rejeitado:", verifyCalendarChannelToken("outro-token", expected) === false);
console.log("[prove-calendar-channel-token] header ausente, rejeitado:", verifyCalendarChannelToken(undefined, expected) === false);
console.log("[prove-calendar-channel-token] comprimento diferente, rejeitado:", verifyCalendarChannelToken("curto", expected) === false);
