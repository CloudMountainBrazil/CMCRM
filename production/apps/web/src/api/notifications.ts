import { apiGet, apiPatch } from "./client.js";

/** Fase 21 (doc 12 §3, Tema 8 Parte B) — sino real do Topbar, substitui `NOTIFICATIONS` hardcoded. */
export type NotificationKind =
  | "aprovacao_pendente"
  | "sla"
  | "alerta_sla"
  | "comunicacao_inbound"
  | "integracao_sync"
  | "reatribuicao"
  | "fechamento_atrasado"
  | "observacao_ia"
  | "digest_canal_indisponivel"
  | "presales_demand";

export interface NotificationDto {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  route: string;
  sourceTable: string | null;
  sourceId: string | null;
  readAt: string | null;
  createdAt: string;
}

export function listNotifications(): Promise<NotificationDto[]> {
  return apiGet("/notifications");
}

export function markNotificationRead(id: string): Promise<NotificationDto> {
  return apiPatch(`/notifications/${id}/read`);
}
