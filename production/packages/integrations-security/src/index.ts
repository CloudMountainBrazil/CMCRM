export { rejectLiteralUnsafeHost, resolvePublicHost, UnsafeHostError } from "./host-guard.js";
export {
  sendMail,
  type MailSendResult,
  assertRecipientsAllowed,
  parseMailAllowlist,
  MailRecipientBlockedError,
  MAIL_ALLOWLIST_ENV,
} from "./mail-guard.js";
export { encryptSecret, decryptSecret } from "./token-crypto.js";
export {
  canonicalJsonDeep,
  gerarParX25519,
  impressaoDaPublica,
  abrirEnvelopeOffline,
  derivarChaveDeUso,
  assinarUsageBatch,
  OFFLINE_MAX_VALIDITY_MS,
  OFFLINE_CLOCK_SKEW_MS,
} from "./iacache.js";
export type {
  ParX25519,
  EnvelopeOffline,
  ConfigOfflineClara,
  PrecosFaturados,
  MotivoDeRecusa,
  ResultadoDoEnvelope,
  EntradaDoEnvelope,
} from "./iacache.js";
export {
  MASCARA,
  redactText,
  redactUrl,
  redactData,
  redactPinoArgs,
  installConsoleRedaction,
  redactingSpanExporter,
  redactErrorEvent,
} from "./redaction.js";
