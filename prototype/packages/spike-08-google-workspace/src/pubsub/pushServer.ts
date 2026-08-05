import "dotenv/config";
import express from "express";
import { loadGoogleWorkspaceConfig } from "../config.js";
import { verifyPushToken } from "./verifyPushToken.js";
import { verifyCalendarChannelToken } from "../calendar/verifyChannelToken.js";

/**
 * Servidor real de recebimento das duas notificações deste spike (doc 09 §3 "watch" + "Pub/Sub").
 * Mecanismos DIFERENTES por rota, de propósito — ver comentário de cada verificação:
 * - `POST /pubsub/gmail`: Pub/Sub push (Gmail) — autenticado por token OIDC assinado (Bearer).
 * - `POST /webhook/calendar`: webhook direto (Calendar) — autenticado por token compartilhado
 *   ecoado no header `X-Goog-Channel-Token`.
 * Só precisa das credenciais de verificação (audience OIDC / channel token), não do OAuth Client
 * completo — pode subir mesmo antes do fluxo de consentimento estar testado.
 */
const config = loadGoogleWorkspaceConfig({ require: [] });

const app = express();
app.use(express.json());

app.post("/pubsub/gmail", async (req, res) => {
  const result = await verifyPushToken(req.header("authorization"), { expectedAudience: config.pubsubPushAudience });
  if (!result.valid) {
    console.warn("[pubsub-gmail] token OIDC inválido — request rejeitado:", result.reason);
    res.sendStatus(401);
    return;
  }
  // Doc 09 §3 "watch"/"history": o corpo do Pub/Sub só confirma QUE algo mudou (historyId novo,
  // base64 em message.data) — não diz O QUE. O próximo passo real é `listHistorySince`
  // (src/gmail/client.ts), fora do escopo deste handler.
  const messageId = req.body?.message?.messageId ?? "desconhecido";
  console.log(`[pubsub-gmail] notificação aceita, messageId=${messageId}`);
  res.sendStatus(204);
});

app.post("/webhook/calendar", (req, res) => {
  const receivedToken = req.header("x-goog-channel-token");
  if (!verifyCalendarChannelToken(receivedToken, config.calendarChannelToken)) {
    console.warn("[webhook-calendar] channel token inválido — request rejeitado");
    res.sendStatus(401);
    return;
  }
  const resourceState = req.header("x-goog-resource-state"); // "sync" | "exists" | "not_exists"
  const channelId = req.header("x-goog-channel-id");
  // Doc 09 §3 "calendar": assim como o Gmail, o webhook do Calendar não diz O QUE mudou, só QUE
  // mudou — `listEvents` com `syncToken` (src/calendar/client.ts) é o próximo passo real.
  console.log(`[webhook-calendar] notificação aceita, channelId=${channelId}, resourceState=${resourceState}`);
  res.sendStatus(200);
});

app.listen(config.pubsubPushPort, () => {
  console.log(
    `[pubsub-push-server] ouvindo em http://localhost:${config.pubsubPushPort} — exponha via túnel HTTPS antes de cadastrar a URL na assinatura push do Pub/Sub e no watch do Calendar.`,
  );
});
