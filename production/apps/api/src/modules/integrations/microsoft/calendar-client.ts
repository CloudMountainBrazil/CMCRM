import { graphRequest } from "./graph-client.js";

/**
 * Fase 11.1 (doc 12): primeira implementação REAL de escrita de evento no Microsoft Graph
 * Calendar API — reaproveita `graphRequest` genérico já existente (`graph-client.ts`, Fase 7),
 * mesmo raciocínio de `google/calendar-client.ts` (síncrono, dentro do request HTTP, doc 12
 * Fase 12 já fez o mesmo para SMTP).
 */
export interface GraphCalendarEventInput {
  title: string;
  description: string | null;
  location: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timezone: string;
}

export interface GraphCalendarEventResult {
  externalId: string;
  updatedIso: string;
}

interface GraphEventResponse {
  id: string;
  lastModifiedDateTime: string;
}

function toGraphEventBody(event: GraphCalendarEventInput): Record<string, unknown> {
  return {
    subject: event.title,
    body: { contentType: "text", content: event.description ?? "" },
    location: event.location ? { displayName: event.location } : undefined,
    isAllDay: event.allDay,
    start: { dateTime: event.startsAt.toISOString(), timeZone: event.timezone },
    end: { dateTime: event.endsAt.toISOString(), timeZone: event.timezone },
  };
}

export async function insertGraphCalendarEvent(
  accessToken: string,
  event: GraphCalendarEventInput,
): Promise<GraphCalendarEventResult> {
  const response = await graphRequest<GraphEventResponse>({
    accessToken,
    method: "POST",
    path: "/me/events",
    body: toGraphEventBody(event),
  });
  return { externalId: response.id, updatedIso: response.lastModifiedDateTime };
}

export async function updateGraphCalendarEvent(
  accessToken: string,
  externalId: string,
  event: GraphCalendarEventInput,
): Promise<GraphCalendarEventResult> {
  const response = await graphRequest<GraphEventResponse>({
    accessToken,
    method: "PATCH",
    path: `/me/events/${externalId}`,
    body: toGraphEventBody(event),
  });
  return { externalId: response.id, updatedIso: response.lastModifiedDateTime };
}

export async function deleteGraphCalendarEvent(
  accessToken: string,
  externalId: string,
): Promise<void> {
  try {
    await graphRequest<void>({ accessToken, method: "DELETE", path: `/me/events/${externalId}` });
  } catch (err) {
    // 404: já removido do lado da Microsoft — resultado desejado já atingido.
    if (err instanceof Error && err.message.includes("404")) return;
    throw err;
  }
}
