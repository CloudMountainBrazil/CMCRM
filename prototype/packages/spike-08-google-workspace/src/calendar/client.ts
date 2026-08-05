import { randomUUID } from "node:crypto";
import { google, type calendar_v3 } from "googleapis";
import type { OAuth2Client } from "../oauth/client.js";

export function createCalendarClient(auth: OAuth2Client): calendar_v3.Calendar {
  return google.calendar({ version: "v3", auth });
}

export interface CalendarWatchResult {
  channelId: string;
  resourceId: string;
  /** Epoch ms — igual ao Gmail, o Google devolve como string epoch ms. Diferente do Gmail (watch
   * sempre expira em no máx. 7 dias), o Calendar não documenta um teto fixo — o valor real
   * devolvido em `expiration` é a única fonte confiável, nunca assumir um número fixo aqui
   * também (mesmo princípio de `decideSyncStrategy` no Gmail: não supor prazo, ler o que a API
   * respondeu). */
  expiration: number;
}

/**
 * Doc 06 §22 "watch" (calendar) + "Pub/Sub" — mecanismo DIFERENTE do Gmail, apesar do nome
 * "watch" em comum: Calendar não publica em um tópico Pub/Sub, entrega a notificação direto por
 * POST no `webhookUrl`, autenticada por um `channelToken` que NÓS escolhemos (segredo
 * compartilhado, comparado em tempo constante — ver `verifyChannelToken.ts`), não por assinatura
 * criptográfica (diferente do Gmail via Pub/Sub OIDC, ver `src/pubsub/verifyPushToken.ts`, e
 * diferente do WhatsApp via HMAC no Spike 7). PENDENTE de execução real: precisa de
 * `webhookUrl` público (túnel) e token OAuth real.
 */
export async function watchCalendar(
  calendar: calendar_v3.Calendar,
  options: { calendarId: string; webhookUrl: string; channelToken: string },
): Promise<CalendarWatchResult> {
  const response = await calendar.events.watch({
    calendarId: options.calendarId,
    requestBody: {
      id: randomUUID(),
      type: "web_hook",
      address: options.webhookUrl,
      token: options.channelToken,
    },
  });
  if (!response.data.id || !response.data.resourceId || !response.data.expiration) {
    throw new Error("Resposta de watch do Calendar sem id/resourceId/expiration — contrato inesperado da API.");
  }
  return { channelId: response.data.id, resourceId: response.data.resourceId, expiration: Number(response.data.expiration) };
}

/** Doc 06 §22 "renovação" — encerra o canal antes de recriar um novo (Calendar não tem "renovar",
 * só "parar o canal antigo e criar um novo" via `channels.stop`). */
export async function stopCalendarChannel(calendar: calendar_v3.Calendar, channel: { channelId: string; resourceId: string }): Promise<void> {
  await calendar.channels.stop({ requestBody: { id: channel.channelId, resourceId: channel.resourceId } });
}

/** Doc 06 §22 "calendar" — lista eventos, usada tanto na carga inicial quanto após uma notificação
 * de mudança (o webhook do Calendar não diz O QUE mudou, só QUE algo mudou — é preciso relistar). */
export async function listEvents(calendar: calendar_v3.Calendar, options: { calendarId: string; syncToken?: string }): Promise<{ events: calendar_v3.Schema$Event[]; nextSyncToken?: string }> {
  const response = await calendar.events.list({
    calendarId: options.calendarId,
    syncToken: options.syncToken,
    singleEvents: true,
  });
  return { events: response.data.items ?? [], nextSyncToken: response.data.nextSyncToken ?? undefined };
}
