import type { BadgeVariant } from "./ui.js";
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

export const SITUACAO = {
  agendada: "Agendada",
  realizada: "Realizada",
  nao_realizada: "Não realizada",
  cancelada: "Cancelada",
} as const;

/** Enquanto não há gravação em andamento, o selo mostra a situação registrada pela pessoa. */
export function seloDaReuniao(meeting: {
  status: MeetingStatus;
  situation?: keyof typeof SITUACAO;
}): { variant: BadgeVariant; label: string } {
  const situacao = meeting.situation ?? "agendada";
  if (meeting.status !== "agendada" && situacao === "agendada") {
    return {
      variant: MEETING_STATUS_VARIANT[meeting.status],
      label: MEETING_STATUS_LABEL[meeting.status],
    };
  }
  const variant = (
    {
      agendada: "inactive",
      realizada: "success",
      nao_realizada: "warning",
      cancelada: "danger",
    } as const
  )[situacao];
  return { variant, label: SITUACAO[situacao] };
}
