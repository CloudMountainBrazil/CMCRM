import { google, type Auth, type calendar_v3 } from "googleapis";

/**
 * Fase 11.1 (doc 12): primeira implementação REAL de leitura/escrita de evento do Google
 * Calendar API — até aqui só existia `watchCalendar` (registro de webhook, `google-adapter.ts`
 * do worker). Vive em `apps/api` porque a escrita (criar/editar/excluir a partir do CMCRM)
 * precisa refletir no provedor de forma SÍNCRONA dentro do próprio request HTTP (mesmo padrão
 * já usado por `CommunicationsService.sendMessage()`/SMTP, doc 12 Fase 12) — não é um job de
 * fundo. A leitura (poll) roda em `infra/temporal` (processo separado, duplica o mínimo
 * necessário, mesmo motivo de `google-adapter.ts`).
 */
export interface GoogleCalendarEventInput {
  title: string;
  description: string | null;
  location: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timezone: string;
}

export interface GoogleCalendarEventResult {
  externalId: string;
  updatedIso: string;
  status: string;
}

function toGoogleEventBody(event: GoogleCalendarEventInput): calendar_v3.Schema$Event {
  const start: calendar_v3.Schema$EventDateTime = event.allDay
    ? { date: event.startsAt.toISOString().slice(0, 10) }
    : { dateTime: event.startsAt.toISOString(), timeZone: event.timezone };
  const end: calendar_v3.Schema$EventDateTime = event.allDay
    ? { date: event.endsAt.toISOString().slice(0, 10) }
    : { dateTime: event.endsAt.toISOString(), timeZone: event.timezone };
  return {
    summary: event.title,
    description: event.description ?? undefined,
    location: event.location ?? undefined,
    start,
    end,
  };
}

function fromGoogleEvent(raw: calendar_v3.Schema$Event): GoogleCalendarEventResult {
  if (!raw.id || !raw.updated)
    throw new Error("Google Calendar devolveu evento sem `id`/`updated`.");
  return { externalId: raw.id, updatedIso: raw.updated, status: raw.status ?? "confirmed" };
}

export async function insertCalendarEvent(
  client: Auth.OAuth2Client,
  event: GoogleCalendarEventInput,
): Promise<GoogleCalendarEventResult> {
  const calendar = google.calendar({ version: "v3", auth: client });
  const response = await calendar.events.insert({
    calendarId: "primary",
    requestBody: toGoogleEventBody(event),
  });
  return fromGoogleEvent(response.data);
}

export async function updateCalendarEvent(
  client: Auth.OAuth2Client,
  externalId: string,
  event: GoogleCalendarEventInput,
): Promise<GoogleCalendarEventResult> {
  const calendar = google.calendar({ version: "v3", auth: client });
  const response = await calendar.events.patch({
    calendarId: "primary",
    eventId: externalId,
    requestBody: toGoogleEventBody(event),
  });
  return fromGoogleEvent(response.data);
}

export async function deleteCalendarEvent(
  client: Auth.OAuth2Client,
  externalId: string,
): Promise<void> {
  const calendar = google.calendar({ version: "v3", auth: client });
  try {
    await calendar.events.delete({ calendarId: "primary", eventId: externalId });
  } catch (err) {
    // 410/404: já removido do lado do Google (ex. apagado por lá entre o poll e esta chamada) —
    // o resultado prático desejado (não existir mais) já está atingido, não é uma falha real.
    // `gaxios` (cliente HTTP do `googleapis`) expõe o status tanto em `.code` (string OU number,
    // varia por versão) quanto em `.response.status` (number) — checa os dois, normalizado.
    const raw = err as { code?: string | number; response?: { status?: number } };
    const status = raw.response?.status ?? (raw.code !== undefined ? Number(raw.code) : undefined);
    if (status === 410 || status === 404) return;
    throw err;
  }
}
