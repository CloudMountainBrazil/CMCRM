import "dotenv/config";
import express from "express";
import { loadMicrosoft365Config } from "../config.js";
import { verifyClientState } from "./verifyClientState.js";

/**
 * Servidor real de recebimento das notificações de mudança do Graph (doc 09 §3 "subscriptions").
 * Duas particularidades do Graph sem equivalente direto no Spike 8:
 *
 * 1. **Handshake de validação** (achado real, documentado pela Microsoft, NÃO existe no Pub/Sub
 *    do Gmail nem no webhook do Calendar do Google): ao criar (ou renovar) uma subscription, o
 *    Graph faz uma chamada síncrona `POST {notificationUrl}?validationToken=<token>` ANTES de
 *    aceitar o pedido — o endpoint precisa responder em até 10 segundos com HTTP 200 e o corpo
 *    `text/plain` contendo EXATAMENTE o `validationToken` recebido (não um JSON, não um subset).
 *    Se o endpoint não responder assim dentro do prazo, `createSubscription`
 *    (`src/graph/subscriptions.ts`) falha imediatamente — o Graph nunca cria uma subscription
 *    para um endpoint que não provou saber responder a este handshake primeiro.
 * 2. **Notificação em lote**: o corpo de uma notificação real do Graph é `{ value: [...] }` —
 *    um ARRAY de itens de notificação, cada um com seu próprio `clientState` e `subscriptionId`
 *    (o Graph pode agrupar notificações de assinaturas diferentes numa única entrega HTTP,
 *    diferente do Pub/Sub do Gmail e do webhook do Calendar, que entregam uma notificação por
 *    request). Por isso a verificação de `clientState` acontece POR ITEM do array, não uma vez
 *    por request.
 */
const config = loadMicrosoft365Config({ require: [] });

const app = express();
app.use(express.text({ type: "*/*" }));

app.post("/notifications/graph", (req, res) => {
  const validationToken = req.query.validationToken;
  if (typeof validationToken === "string") {
    // Handshake de validação — responder em texto puro, exatamente o token recebido, nada mais.
    res.status(200).type("text/plain").send(validationToken);
    return;
  }

  let payload: { value?: Array<{ subscriptionId: string; clientState?: string; resourceData?: unknown }> };
  try {
    payload = JSON.parse(req.body as string);
  } catch {
    res.sendStatus(400);
    return;
  }

  const items = payload.value ?? [];
  for (const item of items) {
    if (!verifyClientState(item.clientState, config.notificationClientState)) {
      console.warn(`[graph-notifications] clientState inválido para subscriptionId=${item.subscriptionId} — item rejeitado`);
      continue;
    }
    // Doc 09 §3 "subscriptions"/"delta": assim como Gmail/Calendar (Spike 8), a notificação do
    // Graph não diz O QUE mudou em detalhe — o próximo passo real é a chamada de delta
    // (`src/graph/delta.ts`), fora do escopo deste handler.
    console.log(`[graph-notifications] notificação aceita, subscriptionId=${item.subscriptionId}`);
  }

  // Doc: o Graph exige HTTP 202 (Accepted) para notificações normais — diferente do handshake de
  // validação (200) e diferente do 204 usado pelo Pub/Sub do Gmail no Spike 8.
  res.sendStatus(202);
});

app.listen(config.notificationPort, () => {
  console.log(
    `[graph-notification-server] ouvindo em http://localhost:${config.notificationPort} — exponha via túnel HTTPS antes de cadastrar a URL em qualquer subscription real do Graph.`,
  );
});
