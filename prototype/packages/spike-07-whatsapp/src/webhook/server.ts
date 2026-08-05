import "dotenv/config";
import express from "express";
import type { Request } from "express";
import { loadWhatsappConfig } from "../config.js";
import { verifySignature } from "./verifySignature.js";
import { sanitizeObjectForLog } from "spike-05-ai-runtime/src/security/sanitize.js";

interface RequestWithRawBody extends Request {
  rawBody?: Buffer;
}

/**
 * Servidor de webhook real (doc 09 §3 "webhook"). Só precisa de META_APP_SECRET (assinatura) e
 * META_WEBHOOK_VERIFY_TOKEN (handshake) — não exige as demais credenciais, para poder subir
 * mesmo antes do número comercial estar totalmente configurado. Precisa ser exposto por um
 * túnel HTTPS público (cmcrm-dev-01 está em rede privada) antes de cadastrar a URL no Meta App
 * Dashboard.
 */
const config = loadWhatsappConfig({ require: ["META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN"] });

const app = express();

// Webhook precisa do corpo bruto (raw) para validar a assinatura HMAC antes de qualquer parse —
// express.json() por padrão descarta o buffer original depois de fazer o parse.
app.use(
  express.json({
    verify: (req: RequestWithRawBody, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === config.webhookVerifyToken) {
    console.log("[webhook-spike07] verificação de handshake aceita");
    res.status(200).send(String(challenge));
    return;
  }
  console.warn("[webhook-spike07] verificação de handshake rejeitada (verify_token não bate)");
  res.sendStatus(403);
});

app.post("/webhook", (req: RequestWithRawBody, res) => {
  const signatureHeader = req.header("x-hub-signature-256");
  const rawBody = req.rawBody;
  if (!rawBody || !verifySignature(config.appSecret, rawBody.toString("utf8"), signatureHeader)) {
    console.warn("[webhook-spike07] assinatura HMAC inválida — request rejeitado");
    res.sendStatus(401);
    return;
  }
  // Doc 09 §3 "status": eventos de status (delivered/read) e mensagens inbound chegam no mesmo
  // formato de payload (entry[].changes[].value), diferenciados pelo campo presente
  // (statuses vs messages). Sanitizado antes de logar, mesma função do Spike 5 (ADR 0005 §3.12).
  console.log("[webhook-spike07] evento recebido:", JSON.stringify(sanitizeObjectForLog(req.body)));
  res.sendStatus(200);
});

app.listen(config.webhookPort, () => {
  console.log(
    `[webhook-spike07] ouvindo em http://localhost:${config.webhookPort}/webhook — exponha via túnel HTTPS antes de cadastrar a URL no Meta App Dashboard.`,
  );
});
