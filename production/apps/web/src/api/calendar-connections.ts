import { apiDelete, apiGet, apiPost } from "./client.js";

export type CalendarConnectionStatus = "desconectado" | "conectando" | "conectado" | "erro";

export interface CalendarConnectionSummaryDto {
  status: CalendarConnectionStatus;
  accountEmail: string | null;
  errorMessage: string | null;
  lastSyncedAt: string | null;
  appConfigured?: boolean;
}

/**
 * Fase 11.2 (doc 12) — "Google Calendar" standalone (Fase 11.1), mesmo desenho dual
 * organização/pessoal já usado pelo e-mail IMAP/SMTP (Fase 12), mas fluxo OAuth por
 * redirect (sem formulário) — mesmo padrão de `connectGoogleIntegration()`.
 */
export function getOrgCalendarConnection(): Promise<CalendarConnectionSummaryDto> {
  return apiGet("/integrations/calendar/organization");
}

export function connectOrgCalendar(): Promise<{ authUrl: string }> {
  return apiPost("/integrations/calendar/organization/connect");
}

export function disconnectOrgCalendar(): Promise<CalendarConnectionSummaryDto> {
  return apiDelete("/integrations/calendar/organization");
}

export function getPersonalCalendarConnection(): Promise<CalendarConnectionSummaryDto> {
  return apiGet("/integrations/calendar/me");
}

export function connectPersonalCalendar(): Promise<{ authUrl: string }> {
  return apiPost("/integrations/calendar/me/connect");
}

export function disconnectPersonalCalendar(): Promise<CalendarConnectionSummaryDto> {
  return apiDelete("/integrations/calendar/me");
}

/**
 * Callback do OAuth (`calendar-connections.service.ts::buildRedirectUrl`) volta com
 * `?provider=google_calendar&status=conectado|erro&message=...` — mesmo formato de
 * `readCallbackFlags()` (Google/Microsoft), provider e rota diferentes.
 */
export function readCalendarCallbackFlags(): {
  status: "conectado" | "erro";
  message: string | null;
} | null {
  const params = new URLSearchParams(window.location.search);
  if (params.get("provider") !== "google_calendar") return null;
  const status = params.get("status");
  if (status !== "conectado" && status !== "erro") return null;
  return { status, message: params.get("message") };
}

export function clearCalendarCallbackFlags(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("provider");
  url.searchParams.delete("status");
  url.searchParams.delete("message");
  window.history.replaceState(window.history.state, "", url);
}
