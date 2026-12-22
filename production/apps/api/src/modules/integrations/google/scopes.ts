/**
 * Portado de `spike-08-google-workspace/src/oauth/scopes.ts` (ADR 0008 §6/§8). `gmail.modify`
 * (não `gmail.readonly`) porque sincronizar "inbox completo nos moldes do TwentyCRM" (doc 07
 * §2.19) exige refletir estado (lido/não lido, arquivado, label) de volta ao Gmail, não só ler.
 * `gmail.send` cobre o envio. A integração fala com a Gmail API (REST, OAuth) para leitura E
 * envio — não IMAP/SMTP literal — porque é o único caminho para watch/history/Pub/Sub (ADR
 * 0008 §8, achado técnico, não reabertura da decisão de profundidade).
 */
// 22/12/2026: `gmail.modify` saiu do pedido de consentimento (correio integrado em revisão).
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send"] as const;

export const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.events"] as const;

export const ALL_GOOGLE_SCOPES = [...GMAIL_SCOPES, ...CALENDAR_SCOPES];
