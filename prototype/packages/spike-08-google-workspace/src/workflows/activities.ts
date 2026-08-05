import "dotenv/config";
import { loadGoogleWorkspaceConfig } from "../config.js";
import { createOAuth2Client, refreshAccessToken } from "../oauth/client.js";
import { createGmailClient, watchMailbox } from "../gmail/client.js";
import { createCalendarClient, watchCalendar, stopCalendarChannel } from "../calendar/client.js";

const OAUTH_REQUIRE = ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI"] as const;

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Spike 8 bloqueado: variável de ambiente ausente (${key}). Nenhuma credencial real foi provisionada ainda.`);
  }
  return value;
}

/**
 * Doc 09 §3 "renovação": a chamada real de renovação acontece dentro de uma Activity, nunca no
 * workflow (sandbox determinístico, sem I/O de rede permitido — mesma disciplina do Spike 5/7,
 * ver `workflows.ts`). PENDENTE de execução real: precisa de `GOOGLE_OAUTH_REFRESH_TOKEN` de uma
 * mailbox já autorizada, que só existe depois de um consentimento OAuth real (`oauth/client.ts`).
 * Este scaffold lê o refresh token de variável de ambiente em vez de um repositório persistente
 * por mailbox — simplificação deliberada de protótipo de validação (mesmo espírito do
 * `loadWhatsappConfig` do Spike 7), não o desenho de storage do Gate F.
 */
export async function renewGmailWatchActivity(_mailboxId: string): Promise<number> {
  const config = loadGoogleWorkspaceConfig({ require: OAUTH_REQUIRE });
  const oauth2Client = createOAuth2Client(config);
  await refreshAccessToken(oauth2Client, requireEnv("GOOGLE_OAUTH_REFRESH_TOKEN"));
  const gmail = createGmailClient(oauth2Client);
  const result = await watchMailbox(gmail, { topicName: config.pubsubTopic });
  return result.expiration;
}

/** Mesmo raciocínio de `renewGmailWatchActivity`, mecanismo diferente (ver `calendar/client.ts`
 * `watchCalendar`): encerra o canal antigo antes de criar o novo. */
export async function renewCalendarWatchActivity(calendarId: string): Promise<number> {
  const config = loadGoogleWorkspaceConfig({ require: OAUTH_REQUIRE });
  const oauth2Client = createOAuth2Client(config);
  await refreshAccessToken(oauth2Client, requireEnv("GOOGLE_OAUTH_REFRESH_TOKEN"));
  const calendar = createCalendarClient(oauth2Client);

  const previousChannelId = process.env.GOOGLE_CALENDAR_CHANNEL_ID;
  const previousResourceId = process.env.GOOGLE_CALENDAR_RESOURCE_ID;
  if (previousChannelId && previousResourceId) {
    await stopCalendarChannel(calendar, { channelId: previousChannelId, resourceId: previousResourceId });
  }

  if (!config.calendarWebhookPublicUrl) {
    throw new Error("GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL ausente — necessário para recriar o canal do Calendar.");
  }
  const result = await watchCalendar(calendar, {
    calendarId,
    webhookUrl: config.calendarWebhookPublicUrl,
    channelToken: config.calendarChannelToken,
  });
  return result.expiration;
}
