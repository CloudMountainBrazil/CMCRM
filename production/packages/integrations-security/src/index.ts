export { rejectLiteralUnsafeHost, resolvePublicHost, UnsafeHostError } from "./host-guard.js";
export {
  sendMail,
  type MailSendResult,
  assertRecipientsAllowed,
  parseMailAllowlist,
  MailRecipientBlockedError,
  MAIL_ALLOWLIST_ENV,
} from "./mail-guard.js";
export {
  protecaoSmtp,
  protecaoImap,
  faltouProtecao,
  SEM_PROTECAO_DE_TRANSPORTE,
} from "./mail-transport.js";
export { encryptSecret, decryptSecret } from "./token-crypto.js";
export { canonicalJsonDeep, derivarChaveDeUso, assinarUsageBatch } from "./iacache.js";

/**
 * Correio integrado desligado (parecer jurídico, questão 22; decisão do dono, 22/12/2026): nenhuma
 * caixa é lida ou sincronizada, em instalação nova ou existente. Envio, calendário e transcrição
 * não passam por aqui. Desenho para refazer: `docs/tecnico/correio-integrado-desenho.md`.
 */
export const CORREIO_INTEGRADO_EM_REVISAO: boolean = true;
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
