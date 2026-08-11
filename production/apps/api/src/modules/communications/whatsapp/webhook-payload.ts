/**
 * Formato real do payload de webhook da Meta (`entry[].changes[].value`, doc 09 §3
 * "webhook"/ADR 0007 §5) — mesma estrutura validada pelo estudo comparativo do ADR 0007 §10.1
 * (DeskcommCRM usa o mesmo shape). Nenhum SDK oficial: parse manual do JSON cru, mesmo padrão
 * do spike (`sanitizeObjectForLog` antes de logar, aqui só extração).
 */
export interface WhatsappInboundMessage {
  phoneNumberId: string;
  waId: string;
  contactName: string | null;
  waMessageId: string;
  body: string;
  timestamp: string;
}

interface WhatsappWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: Array<{
          from?: string;
          id?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
        }>;
      };
    }>;
  }>;
}

/**
 * Extrai só mensagens inbound de texto (achado do doc 09 §3: eventos de status
 * delivered/read chegam no MESMO formato de payload, diferenciados pelo campo `statuses` vs
 * `messages` presente em `value` — só `messages` é tratado nesta fase, `statuses` fica
 * documentado como trabalho futuro não fabricado). Número de celular brasileiro sem o 9º
 * dígito (achado do ADR 0007 §10.1, DeskcommCRM) não é normalizado aqui — registrado como
 * limitação conhecida, mesmo princípio de não fabricar resolução de contato sem caso real
 * para testar contra.
 */
export function extractInboundMessages(payload: unknown): WhatsappInboundMessage[] {
  const body = payload as WhatsappWebhookPayload;
  const result: WhatsappInboundMessage[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value?.messages || !value.metadata?.phone_number_id) continue;
      const phoneNumberId = value.metadata.phone_number_id;
      for (const message of value.messages) {
        if (message.type !== "text" || !message.id || !message.from || !message.text?.body)
          continue;
        const contact = value.contacts?.find((c) => c.wa_id === message.from);
        result.push({
          phoneNumberId,
          waId: message.from,
          contactName: contact?.profile?.name ?? null,
          waMessageId: message.id,
          body: message.text.body,
          timestamp: message.timestamp ?? String(Math.floor(Date.now() / 1000)),
        });
      }
    }
  }
  return result;
}
