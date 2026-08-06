import { google, type Auth } from "googleapis";

/**
 * Duplicado deliberadamente de `apps/api/src/modules/integrations/google/oauth-client.ts` —
 * mesmo motivo de `token-crypto.ts`/`watch-renewal-timing.ts` (2 processos independentemente
 * deployáveis, `infra-temporal` não consome `apps/api` como dependência). Só o subconjunto
 * necessário para a Activity de renovação (refresh de token + `users.watch`/`events.watch`) —
 * a construção da URL de consentimento e a troca do `code` inicial moram só em `apps/api`
 * (rotas HTTP, não execução de fundo).
 */
export interface GoogleOAuthEnvConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function loadGoogleOAuthEnvConfig(): GoogleOAuthEnvConfig {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("Google Workspace não configurado: GOOGLE_OAUTH_CLIENT_ID/GOOGLE_OAUTH_CLIENT_SECRET/GOOGLE_OAUTH_REDIRECT_URI ausentes (ADR 0008).");
  }
  return { clientId, clientSecret, redirectUri };
}

export function createGoogleOAuth2Client(config: GoogleOAuthEnvConfig): Auth.OAuth2Client {
  return new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
}

export async function refreshGoogleAccessToken(client: Auth.OAuth2Client, refreshToken: string): Promise<Auth.Credentials> {
  client.setCredentials({ refresh_token: refreshToken });
  const { credentials } = await client.refreshAccessToken();
  return credentials;
}

/** Doc 06 §22 "watch" (Gmail) — renova chamando `users.watch` de novo (não existe endpoint de "renovar" distinto, ADR 0008 §7). PENDENTE de execução real: precisa de `GOOGLE_PUBSUB_TOPIC` real com `gmail-api-push@system.gserviceaccount.com` autorizado. */
export async function watchGmail(client: Auth.OAuth2Client, topicName: string): Promise<{ expirationEpochMs: number }> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const response = await gmail.users.watch({ userId: "me", requestBody: { topicName, labelIds: ["INBOX"] } });
  const expiration = response.data.expiration;
  if (!expiration) throw new Error("Gmail users.watch não devolveu `expiration`.");
  return { expirationEpochMs: Number(expiration) };
}

/** Chamada real mínima (`users.getProfile`) usada pela Activity de ingestão como prova de token válido — `gmail.users.history.list` real (ADR 0008 §4.6, sincronização incremental a partir de `historyId`) fica PENDENTE de uma credencial real para ter um `historyId` genuíno contra o qual rodar. */
export async function getGmailProfileEmailAddress(client: Auth.OAuth2Client): Promise<string | null | undefined> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const response = await gmail.users.getProfile({ userId: "me" });
  return response.data.emailAddress;
}

/** Doc 06 §22 "watch" (Calendar) — diferente do Gmail, não existe "renovar": encerra o canal antigo (se houver) e cria um novo (ADR 0008 §7). PENDENTE de execução real: precisa de túnel HTTPS público (`GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL`). */
export async function watchCalendar(client: Auth.OAuth2Client, options: { channelId: string; webhookUrl: string; channelToken: string }): Promise<{ resourceId: string; expirationEpochMs: number }> {
  const calendar = google.calendar({ version: "v3", auth: client });
  const response = await calendar.events.watch({
    calendarId: "primary",
    requestBody: { id: options.channelId, type: "web_hook", address: options.webhookUrl, token: options.channelToken },
  });
  const resourceId = response.data.resourceId;
  const expiration = response.data.expiration;
  if (!resourceId || !expiration) throw new Error("Calendar events.watch não devolveu `resourceId`/`expiration`.");
  return { resourceId, expirationEpochMs: Number(expiration) };
}
