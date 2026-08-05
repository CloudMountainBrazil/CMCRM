import "dotenv/config";
import { loadMicrosoft365Config } from "../src/config.js";
import { createSubscription, toExpirationDateTime, MAX_SUBSCRIPTION_LIFETIME_MINUTES } from "../src/graph/subscriptions.js";
import { resolveMailboxScope, resolveMailboxResourcePath } from "../src/mailbox/sharedMailboxPolicy.js";

// PENDENTE de execução real (doc 06 §22 "subscriptions"): precisa de um access token real
// (delegado ou de aplicação) e de um `notificationUrl` público que já responda ao handshake de
// validação (`src/graph/notificationServer.ts`) — mesma exigência de túnel HTTPS do Spike 8.
async function main() {
  const config = loadMicrosoft365Config({ require: [] });
  const accessToken = process.env.MS_GRAPH_ACCESS_TOKEN;
  if (!accessToken || !config.notificationPublicUrl) {
    console.error("defina MS_GRAPH_ACCESS_TOKEN e MS_GRAPH_NOTIFICATION_PUBLIC_URL antes de rodar este script.");
    process.exit(1);
  }
  const scope = resolveMailboxScope({ targetUserPrincipalName: config.sharedMailboxUpn, useApplicationPermissions: false }).scope;
  const subscription = await createSubscription(accessToken, {
    resource: "mail",
    resourcePath: resolveMailboxResourcePath(scope, "/mailFolders/inbox/messages"),
    changeType: "created,updated,deleted",
    notificationUrl: `${config.notificationPublicUrl}/notifications/graph`,
    clientState: config.notificationClientState,
    expirationDateTime: toExpirationDateTime(Date.now() + MAX_SUBSCRIPTION_LIFETIME_MINUTES * 60 * 1000),
  });
  console.log("[prove-subscription-create] subscription criada:", JSON.stringify(subscription));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
