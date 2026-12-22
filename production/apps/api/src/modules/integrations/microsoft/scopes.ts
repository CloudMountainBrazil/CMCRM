/**
 * Portado de `spike-09-microsoft-365/src/oauth/scopes.ts` (ADR 0009 §6/§8). `Mail.ReadWrite`
 * (não `Mail.Read`) — mesmo raciocínio do `gmail.modify` (Google): refletir estado de volta ao
 * Outlook exige escrita. `offline_access` é o equivalente funcional do `access_type=offline`
 * do Google: sem ele a resposta não inclui `refresh_token`. Escopo de aplicação (shared
 * mailbox app-only, `Application Access Policy`, ADR 0009 §8) fora do escopo desta fase (doc
 * 10 §3 Fase 7 pede "sync de e-mail/agenda", não caixa compartilhada — sem caso de uso real
 * para escopar contra, não fabricado aqui).
 */
// 22/12/2026: `Mail.ReadWrite` saiu do pedido de consentimento (correio integrado em revisão).
export const DELEGATED_MAIL_SCOPES = ["Mail.Send"] as const;
export const DELEGATED_CALENDAR_SCOPES = ["Calendars.ReadWrite"] as const;
export const DELEGATED_SCOPES = [
  "offline_access",
  "openid",
  "profile",
  ...DELEGATED_MAIL_SCOPES,
  ...DELEGATED_CALENDAR_SCOPES,
];
