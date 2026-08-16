import type { BadgeVariant } from "design-system";
import type { MeetingStatus } from "../../api/meetings.js";
import { formatEventDateTime } from "../../shared/datetime.js";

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

/**
 * Fase 2 (doc 18 §2 item 4, achado real): `scheduledAt` é `timestamptz` (migration 0008) e
 * esta função não especificava fuso — caía no fuso do NAVEGADOR, frágil (depende da
 * máquina de quem está vendo). Corrigido delegando a `formatEventDateTime`
 * (`shared/datetime.ts`), que ancora explicitamente em América/São Paulo.
 */
export function formatMeetingDateLabel(scheduledAt: string): string {
  return formatEventDateTime(scheduledAt);
}
