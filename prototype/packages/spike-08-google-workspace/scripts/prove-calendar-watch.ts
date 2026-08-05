import "dotenv/config";
import { loadGoogleWorkspaceConfig } from "../src/config.js";
import { createOAuth2Client, refreshAccessToken } from "../src/oauth/client.js";
import { createCalendarClient, watchCalendar, listEvents } from "../src/calendar/client.js";

/**
 * Doc 09 §3 "watch" (calendar) + "calendar" contra a API real. PENDENTE: precisa de
 * GOOGLE_OAUTH_REFRESH_TOKEN e de GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL (túnel HTTPS público — ver
 * README.md "Como desbloquear").
 */
async function main() {
  const config = loadGoogleWorkspaceConfig({ require: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI"] });
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!refreshToken || !config.calendarWebhookPublicUrl) {
    console.error("uso: defina GOOGLE_OAUTH_REFRESH_TOKEN e GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL no .env antes de rodar este script.");
    process.exit(1);
  }
  const oauth2Client = createOAuth2Client(config);
  await refreshAccessToken(oauth2Client, refreshToken);
  const calendar = createCalendarClient(oauth2Client);

  const calendarId = config.testAccountEmail ?? "primary";
  const watch = await watchCalendar(calendar, { calendarId, webhookUrl: config.calendarWebhookPublicUrl, channelToken: config.calendarChannelToken });
  console.log("[prove-calendar-watch] canal registrado:", { channelId: watch.channelId, expiresAt: new Date(watch.expiration).toISOString() });

  const { events, nextSyncToken } = await listEvents(calendar, { calendarId });
  console.log(`[prove-calendar-watch] ${events.length} evento(s) na carga inicial, syncToken obtido: ${Boolean(nextSyncToken)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
