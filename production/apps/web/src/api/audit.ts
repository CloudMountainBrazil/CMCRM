import { apiGet } from "./client.js";

export interface AuditLogChanges {
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
}

export interface AuditLogEntryDto {
  id: string;
  actorUserId: string | null;
  actorUserName: string | null;
  action: string;
  entityTable: string;
  entityId: string;
  changes: AuditLogChanges;
  createdAt: string;
}

export interface AuditLogPageDto {
  items: AuditLogEntryDto[];
  page: number;
  pageSize: number;
  total: number;
  /** Nome de cada identificador citado na página. */
  names?: Record<string, string>;
}

export interface ListAuditLogFilter {
  entityTable?: string;
  entityId?: string;
  action?: string;
  actorUserId?: string;
  autor?: "pessoas" | "sistema";
  page?: number;
  pageSize?: number;
}

/**
 * Cliente real da trilha de auditoria GERAL (doc 10 §3 Fase 11, `GET /audit-log`, restrito a
 * `org_admin`) — não confundir com `listAiRuns` (`api/ai.ts`), a trilha de execuções de IA da
 * Fase 10 (`/app/admin/audit`), escopo diferente e intencional.
 */
export function listAuditLog(filter: ListAuditLogFilter = {}): Promise<AuditLogPageDto> {
  const params = new URLSearchParams();
  if (filter.entityTable) params.set("entityTable", filter.entityTable);
  if (filter.entityId) params.set("entityId", filter.entityId);
  if (filter.action) params.set("action", filter.action);
  if (filter.autor) params.set("autor", filter.autor);
  if (filter.actorUserId) params.set("actorUserId", filter.actorUserId);
  if (filter.page) params.set("page", String(filter.page));
  if (filter.pageSize) params.set("pageSize", String(filter.pageSize));
  const query = params.toString();
  return apiGet(`/audit-log${query ? "?" + query : ""}`);
}
