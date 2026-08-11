import type { BadgeVariant } from "design-system";
import type { MeetingStatus } from "../../api/meetings.js";

export const MEETING_STATUS_LABEL: Record<MeetingStatus, string> = {
  agendada: "Agendada",
  processando: "Processando",
  processada: "Processada",
  falha: "Falha",
};

export const MEETING_STATUS_VARIANT: Record<MeetingStatus, BadgeVariant> = {
  agendada: "inactive",
  processando: "warning",
  processada: "success",
  falha: "danger",
};

export function formatMeetingDateLabel(scheduledAt: string): string {
  return new Date(scheduledAt).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
