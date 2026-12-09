import { apiGet, apiPatch } from "./client.js";

/** Fase 21 (doc 12 §3, Tema 8 Parte B) — sino real do Topbar, substitui `NOTIFICATIONS` hardcoded. */
export type NotificationKind =
  | "aprovacao_pendente"
  | "aprovacao_decidida"
  | "aprovacao_escalada"
  | "sla"
  | "alerta_sla"
  | "comunicacao_inbound"
  | "integracao_sync"
  | "reatribuicao"
  | "fechamento_atrasado"
  | "observacao_ia"
  | "digest_canal_indisponivel"
  | "presales_demand"
  // CMIaM (F3): alertas aos administradores — acesso administrativo por máquina (R15/R16), saída global
  // não confirmada e mudanças de estado da contingência. A interface só navega pela `route`.
  | "cmiam_acesso_administrativo";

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

/** CRM-VIDEO5 (D10a): marca como lidos todos os avisos do usuário (não reescreve a data dos já lidos). */
export function markAllNotificationsRead(): Promise<{ marked: number }> {
  return apiPatch("/notifications/read-all");
}

export function markNotificationRead(id: string): Promise<NotificationDto> {
  return apiPatch(`/notifications/${id}/read`);
}
