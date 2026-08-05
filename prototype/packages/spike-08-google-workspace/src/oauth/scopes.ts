/**
 * Doc 07 §2.19 "profundidade de sync de e-mail/calendário": inbox completo, não só agenda.
 * `gmail.modify` (não `gmail.readonly`) porque sincronizar "inbox completo nos moldes do
 * TwentyCRM" exige refletir estado (lido/não lido, arquivado, label) de volta ao Gmail, não só
 * ler. `gmail.send` cobre o envio — decisão registrada no ADR 0008 §6: a integração fala com a
 * Gmail API para leitura E envio, não IMAP/SMTP literal, porque a API já cobre as duas pontas e
 * é o único caminho para watch/history/Pub/Sub (IMAP não tem equivalente a nenhum dos três).
 */
export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
] as const;

/** Doc 06 §22 "calendar" — eventos, não só leitura, para permitir agendar reunião a partir do CRM. */
export const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.events"] as const;

export const ALL_SCOPES = [...GMAIL_SCOPES, ...CALENDAR_SCOPES];
