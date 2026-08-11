/**
 * Porta real de `prototype/packages/spike-07-whatsapp/src/graph/client.ts` (ADR 0007 §4/§5)
 * para produção — mesma chamada real à Graph API (`graph.facebook.com`), nunca simulada.
 * Config vem de env global (`META_*`) — não existe ainda cofre de credencial por tenant
 * (Fase 10/12, achado registrado na migration 0007). Falha-rápido com erro real e visível
 * quando a env var não existe, nunca finge sucesso (doc 00 §5 regra 7).
 */
export interface WhatsappGraphConfig {
  accessToken: string;
  phoneNumberId: string;
  graphApiVersion: string;
}

export class WhatsappNotConfiguredError extends Error {
  constructor(missing: readonly string[]) {
    super(
      `WhatsApp Cloud API não configurado — variável(is) de ambiente ausente(s): ${missing.join(", ")}. Nenhuma chamada real foi feita (nenhuma credencial de WhatsApp foi provisionada ainda, ver ADR 0007 §3/doc 10 §3 Fase 5).`,
    );
    this.name = "WhatsappNotConfiguredError";
  }
}

export function loadWhatsappGraphConfig(): WhatsappGraphConfig {
  const required = ["META_ACCESS_TOKEN", "META_PHONE_NUMBER_ID"] as const;
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) throw new WhatsappNotConfiguredError(missing);
  return {
    accessToken: process.env.META_ACCESS_TOKEN!,
    phoneNumberId: process.env.META_PHONE_NUMBER_ID!,
    graphApiVersion: process.env.META_GRAPH_API_VERSION ?? "v21.0",
  };
}

function graphUrl(config: WhatsappGraphConfig, path: string): string {
  return `https://graph.facebook.com/${config.graphApiVersion}/${path}`;
}

interface SendMessageApiResult {
  messages: Array<{ id: string }>;
}

/** Envio real de mensagem de sessão livre (texto) — exige janela de 24h aberta do lado da Meta (ADR 0007 §4.2, não reforçado aqui em código, documentado como responsabilidade do operador humano nesta fase). */
export async function sendWhatsappTextMessage(
  config: WhatsappGraphConfig,
  input: { to: string; body: string },
): Promise<{ waMessageId: string }> {
  const response = await fetch(graphUrl(config, `${config.phoneNumberId}/messages`), {
    method: "POST",
    headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: input.to,
      type: "text",
      text: { body: input.body },
    }),
  });
  const body = (await response.json()) as SendMessageApiResult & { error?: { message?: string } };
  if (!response.ok) {
    throw new Error(
      `Graph API ${response.status} ao enviar mensagem: ${body.error?.message ?? JSON.stringify(body)}`,
    );
  }
  const message = body.messages[0];
  if (!message) throw new Error("Graph API não retornou nenhuma mensagem no resultado do envio.");
  return { waMessageId: message.id };
}
