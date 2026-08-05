import "dotenv/config";
import { loadGoogleWorkspaceConfig } from "../src/config.js";
import { createOAuth2Client, refreshAccessToken } from "../src/oauth/client.js";
import { createGmailClient, watchMailbox, listHistorySince } from "../src/gmail/client.js";

/**
 * Doc 09 §3 "watch" + "Pub/Sub" + "history" contra a API real do Gmail. PENDENTE: precisa de
 * GOOGLE_OAUTH_REFRESH_TOKEN (de um consentimento OAuth real já concedido) e de
 * GOOGLE_PUBSUB_TOPIC apontando para um tópico real com gmail-api-push@system.gserviceaccount.com
 * autorizado como publicador (ver README.md "Como desbloquear").
 */
async function main() {
  const config = loadGoogleWorkspaceConfig({ require: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI"] });
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!refreshToken) {
    console.error("uso: defina GOOGLE_OAUTH_REFRESH_TOKEN no .env (obtido via prove-oauth-token-exchange.ts) antes de rodar este script.");
    process.exit(1);
  }
  const oauth2Client = createOAuth2Client(config);
  await refreshAccessToken(oauth2Client, refreshToken);
  const gmail = createGmailClient(oauth2Client);

  const watch = await watchMailbox(gmail, { topicName: config.pubsubTopic });
  console.log("[prove-gmail-watch] watch registrado:", { historyId: watch.historyId, expiresAt: new Date(watch.expiration).toISOString() });

  const history = await listHistorySince(gmail, watch.historyId);
  console.log("[prove-gmail-watch] history.list a partir do historyId do próprio watch (deve vir vazio, é o baseline):", history.historyRecords.length === 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
