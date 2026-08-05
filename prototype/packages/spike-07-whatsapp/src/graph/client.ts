import type { WhatsappConfig } from "../config.js";

function graphUrl(config: WhatsappConfig, path: string): string {
  return `https://graph.facebook.com/${config.graphApiVersion}/${path}`;
}

async function graphFetch<T>(config: WhatsappConfig, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(graphUrl(config, path), {
    ...init,
    headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json", ...init.headers },
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`Graph API ${response.status} em ${path}: ${JSON.stringify(body)}`);
  }
  return body as T;
}

function firstMessageId(result: { messages: Array<{ id: string }> }): string {
  const message = result.messages[0];
  if (!message) {
    throw new Error("Graph API não retornou nenhuma mensagem no resultado do envio.");
  }
  return message.id;
}

export interface SendTemplateInput {
  to: string;
  templateName: string;
  languageCode: string;
  components?: unknown[];
}

export interface SendMessageResult {
  messagingProduct: "whatsapp";
  waMessageId: string;
}

/** Doc 09 §3 "templates" — envia uma mensagem de template pré-aprovada, chamada real à Cloud API. */
export async function sendTemplateMessage(config: WhatsappConfig, input: SendTemplateInput): Promise<SendMessageResult> {
  const body = {
    messaging_product: "whatsapp",
    to: input.to,
    type: "template",
    template: { name: input.templateName, language: { code: input.languageCode }, components: input.components ?? [] },
  };
  const result = await graphFetch<{ messages: Array<{ id: string }> }>(config, `${config.phoneNumberId}/messages`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return { messagingProduct: "whatsapp", waMessageId: firstMessageId(result) };
}

/** Doc 09 §3 "mídia" (envio) — anexo por link já hospedado (imagem/documento/áudio/vídeo). */
export async function sendMediaMessage(
  config: WhatsappConfig,
  input: { to: string; mediaType: "image" | "document" | "audio" | "video"; link: string; caption?: string },
): Promise<SendMessageResult> {
  const body = {
    messaging_product: "whatsapp",
    to: input.to,
    type: input.mediaType,
    [input.mediaType]: { link: input.link, caption: input.caption },
  };
  const result = await graphFetch<{ messages: Array<{ id: string }> }>(config, `${config.phoneNumberId}/messages`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return { messagingProduct: "whatsapp", waMessageId: firstMessageId(result) };
}

/** Doc 09 §3 "templates" — lista os templates da WABA e o status de aprovação de cada um. */
export async function listMessageTemplates(config: WhatsappConfig) {
  return graphFetch<{ data: Array<{ id: string; name: string; status: string; language: string }> }>(
    config,
    `${config.wabaId}/message_templates`,
  );
}

/** Doc 09 §3 "número comercial" — status de verificação/qualidade do número configurado. */
export async function getPhoneNumberStatus(config: WhatsappConfig) {
  return graphFetch<{
    id: string;
    display_phone_number: string;
    verified_name: string;
    code_verification_status: string;
    quality_rating: string;
  }>(config, `${config.phoneNumberId}?fields=display_phone_number,verified_name,code_verification_status,quality_rating`);
}

/**
 * Doc 09 §3 "Embedded Signup" — só a metade de backend do fluxo. O Embedded Signup em si é
 * client-side (popup do Facebook Login for Business aberto pelo usuário logado no CMCRM); não
 * existe endpoint de API para "fazer" o fluxo por trás. Isto troca o `code` de autorização
 * (capturado pelo callback do popup) por um token de acesso real via Graph API.
 */
export async function exchangeEmbeddedSignupCode(config: WhatsappConfig, code: string) {
  const url = `${graphUrl(config, "oauth/access_token")}?client_id=${config.appId}&client_secret=${config.appSecret}&code=${encodeURIComponent(code)}`;
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`Troca de código do Embedded Signup falhou: ${JSON.stringify(body)}`);
  }
  return body as { access_token: string; token_type: string; expires_in?: number };
}

/** Passo final do Embedded Signup: assina o app para receber eventos da WABA recém-conectada. */
export async function subscribeWabaToApp(config: WhatsappConfig) {
  return graphFetch<{ success: boolean }>(config, `${config.wabaId}/subscribed_apps`, { method: "POST" });
}
