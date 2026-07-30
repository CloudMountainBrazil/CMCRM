import type { BadgeVariant } from "design-system";
import type { Meeting } from "mock-data";
import { meetingRoute } from "../today/format";

/**
 * Referência de "agora" para rótulos relativos de Reuniões/Aprovações (Fase
 * 10) — mesmo dia de referência ("hoje", 28/07/2026) usado por Meu Dia
 * (Fase 6) e Comunicações (Fase 7, `COMMUNICATIONS_REFERENCE_NOW`), fixado
 * depois da reunião da Atlas (17:00Z) e do forecast interno (19:00Z) para
 * que ambas apareçam como "Hoje" na lista.
 */
export const MEETINGS_REFERENCE_NOW = new Date("2026-07-28T21:00:00.000Z");

const SAO_PAULO_TZ = "America/Sao_Paulo";

function dayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: SAO_PAULO_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** "Hoje, 14:00" / "Ontem, 10:00" / "28/07, 14:00" — mesmo padrão do wireframe (lista de Reuniões). */
export function formatMeetingDateLabel(iso: string, now: Date = MEETINGS_REFERENCE_NOW): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: SAO_PAULO_TZ });
  const dateDay = dayKey(date);
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  if (dateDay === today) return `Hoje, ${time}`;
  if (dateDay === yesterday) return `Ontem, ${time}`;
  return `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: SAO_PAULO_TZ })}, ${time}`;
}

export function meetingProcessRoute(meetingId: string): string | undefined {
  const route = meetingRoute(meetingId);
  return route === "/app/meetings" ? undefined : `${route}/process`;
}

export interface MeetingBadgeInfo {
  label: string;
  variant: BadgeVariant | "muted";
}

export function briefingBadge(meeting: Meeting): MeetingBadgeInfo {
  return meeting.briefingReady ? { label: "Pronto", variant: "success" } : { label: "Sem briefing", variant: "warning" };
}

export function postProcessingBadge(meeting: Meeting): MeetingBadgeInfo {
  if (meeting.status === "processada") return { label: "Processado", variant: "success" };
  if (meeting.status === "em-processamento") return { label: "Processando", variant: "warning" };
  return { label: "—", variant: "muted" };
}

export function followUpBadge(meeting: Meeting): MeetingBadgeInfo {
  if (meeting.status === "processada" && meeting.followUpDraft) return { label: "Enviado", variant: "success" };
  return { label: "—", variant: "muted" };
}
