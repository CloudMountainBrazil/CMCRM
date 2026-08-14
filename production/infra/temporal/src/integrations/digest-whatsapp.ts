/**
 * Fase 7 do doc 14 — digest proativo por WhatsApp. Duplicado deliberadamente de
 * `apps/api/src/modules/communications/whatsapp/graph-client.ts` (mesmo motivo de
 * `token-crypto.ts`) — config é de DEPLOYMENT (`META_ACCESS_TOKEN`/`META_PHONE_NUMBER_ID`),
 * não por organização (decisão já registrada no produto: WhatsApp direto via Cloud API
 * oficial, sem BSP, um número por instalação — ver `feedback_cmcrm_whatsapp_channel_decision`).
 *
 * ⚠ Igual ao ramo de e-mail: nunca finge sucesso. Sem as env vars, o chamador já pulou este
 * usuário na fase "preparar" do sweep (`daily-digest-sweep.ts`) — esta função só é chamada
 * quando a checagem já passou, mas revalida de novo aqui (mesma disciplina de "checar de novo
 * na hora de usar" já aplicada ao host de SMTP/IMAP).
 */
export class DigestWhatsappNotConfiguredError extends Error {
  constructor(missing: readonly string[]) {
    super(`WhatsApp Cloud API não configurado para o digest — variável(is) ausente(s): ${missing.join(", ")}.`);
    this.name = "DigestWhatsappNotConfiguredError";
  }
}

function loadConfig(): { accessToken: string; phoneNumberId: string; graphApiVersion: string } {
  const required = ["META_ACCESS_TOKEN", "META_PHONE_NUMBER_ID"] as const;
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) throw new DigestWhatsappNotConfiguredError(missing);
  return {
    accessToken: process.env.META_ACCESS_TOKEN!,
    phoneNumberId: process.env.META_PHONE_NUMBER_ID!,
    graphApiVersion: process.env.META_GRAPH_API_VERSION ?? "v21.0",
  };
}

function buildDigestText(toName: string | null, lines: string[]): string {
  const greeting = toName ? `Bom dia, ${toName}.` : "Bom dia.";
  const bullets = lines.map((line) => `- ${line}`).join("\n");
  return `${greeting}\n\nSeu resumo do dia no CMCRM:\n\n${bullets}\n\nAbra o Meu Dia para ver os detalhes.`;
}

interface SendMessageApiResult {
  messages: Array<{ id: string }>;
  error?: { message?: string };
}

export async function sendDigestWhatsapp(input: {
  to: string;
  toName: string | null;
  lines: string[];
}): Promise<{ waMessageId: string }> {
  const config = loadConfig();
  const body = buildDigestText(input.toName, input.lines);
  const response = await fetch(
    `https://graph.facebook.com/${config.graphApiVersion}/${config.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: input.to, type: "text", text: { body } }),
    },
  );
  const responseBody = (await response.json()) as SendMessageApiResult;
  if (!response.ok) {
    throw new Error(
      `Graph API ${response.status} ao enviar digest por WhatsApp: ${responseBody.error?.message ?? JSON.stringify(responseBody)}`,
    );
  }
  const message = responseBody.messages[0];
  if (!message) throw new Error("Graph API não retornou nenhuma mensagem no resultado do envio do digest.");
  return { waMessageId: message.id };
}
