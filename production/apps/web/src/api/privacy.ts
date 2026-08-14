import { apiDownload, apiGet, apiPatch, apiPost } from "./client.js";

/** Fase 1 do doc 14 — LGPD: retenção, direito do titular e exportação de dados do tenant. */
export interface RetentionPolicyDto {
  dataType: string;
  label: string;
  description: string;
  defaultDays: number;
  privileged: boolean;
  hasStoredFiles: boolean;
  /** false = a organização nunca salvou política para este tipo; o que se vê é o padrão sugerido. */
  configured: boolean;
  retentionDays: number;
  enabled: boolean;
  updatedAt: string | null;
}

export interface DataSubjectRequestDto {
  id: string;
  kind: "acesso" | "esquecimento" | "portabilidade";
  subjectType: "pessoa" | "lead";
  subjectId: string | null;
  subjectLabel: string;
  status: "pendente" | "concluido" | "rejeitado";
  notes: string | null;
  result: unknown;
  executedAt: string | null;
  createdAt: string;
  requestedByName: string | null;
}

export interface RetentionSweepResultDto {
  organizationsScanned: number;
  deletedByType: Record<string, number>;
  storageObjectsDeleted: number;
  errors: string[];
}

export function listRetentionPolicies(): Promise<RetentionPolicyDto[]> {
  return apiGet("/privacy/retention-policies");
}

export function upsertRetentionPolicy(
  dataType: string,
  payload: { retentionDays: number; enabled: boolean },
): Promise<unknown> {
  return apiPatch(`/privacy/retention-policies/${dataType}`, payload);
}

export function runRetentionSweep(): Promise<RetentionSweepResultDto> {
  return apiPost("/privacy/retention/run", {});
}

export function listDataSubjectRequests(): Promise<DataSubjectRequestDto[]> {
  return apiGet("/privacy/data-subject-requests");
}

export function createDataSubjectRequest(payload: {
  kind: "acesso" | "esquecimento" | "portabilidade";
  subjectType: "pessoa" | "lead";
  subjectId: string;
  notes?: string;
}): Promise<DataSubjectRequestDto> {
  return apiPost("/privacy/data-subject-requests", payload);
}

export function executeDataSubjectRequest(id: string): Promise<DataSubjectRequestDto> {
  return apiPost(`/privacy/data-subject-requests/${id}/execute`, {});
}

export function rejectDataSubjectRequest(id: string, notes?: string): Promise<unknown> {
  return apiPost(`/privacy/data-subject-requests/${id}/reject`, { notes });
}

/** Baixa o arquivo completo (JSON com manifesto e checksum) — pode ter dezenas de MB. */
export function downloadTenantExport(): Promise<{ blob: Blob; fileName: string }> {
  return apiDownload("/privacy/export");
}
