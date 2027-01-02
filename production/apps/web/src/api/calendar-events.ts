import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export type CalendarEventSource = "manual" | "google" | "microsoft";

export interface CalendarEventDto {
  id: string;
  ownerUserId: string;
  /** CRM-V: o evento é visível ao dono e a estes participantes; só o dono escreve. */
  attendeeUserIds: string[];
  source: CalendarEventSource;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  timezone: string;
  status: string;
  externalId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCalendarEventPayload {
  title: string;
  description?: string;
  location?: string;
  startsAt: string;
  endsAt: string;
  allDay?: boolean;
  timezone?: string;
  attendeeUserIds?: string[];
}

export interface UpdateCalendarEventPayload {
  title?: string;
  description?: string;
  location?: string;
  startsAt?: string;
  endsAt?: string;
  allDay?: boolean;
  timezone?: string;
  attendeeUserIds?: string[];
}

/**
 * Fase 11.2 (doc 12): API direta do `calendar-events` real (Fase 11.1) — sem `target`
 * (conexão Google/Microsoft) aqui, o componente genérico `EventManager` (Fase 11) não tem
 * um seletor de conexão no formulário; eventos criados por esta tela são sempre `source:
 * "manual"` (local-only). Gap real registrado na seção 6 do plano: escrever de volta a um
 * provedor a partir desta UI fica para quando a validação ponta a ponta real (Fase 11.1)
 * rodar — hoje já é possível via API direta (`target` no body), só não pela tela.
 */
export function listCalendarEvents(
  filter: { from?: string; to?: string } = {},
): Promise<CalendarEventDto[]> {
  const params = new URLSearchParams();
  if (filter.from) params.set("from", filter.from);
  if (filter.to) params.set("to", filter.to);
  const query = params.toString();
  return apiGet(`/calendar-events${query ? "?" + query : ""}`);
}

export function createCalendarEvent(
  payload: CreateCalendarEventPayload,
  chave?: string,
): Promise<CalendarEventDto> {
  return apiPost("/calendar-events", payload, chave);
}

export function updateCalendarEvent(
  id: string,
  payload: UpdateCalendarEventPayload,
): Promise<CalendarEventDto> {
  return apiPatch(`/calendar-events/${id}`, payload);
}

export function deleteCalendarEvent(id: string): Promise<{ id: string }> {
  return apiDelete(`/calendar-events/${id}`);
}
