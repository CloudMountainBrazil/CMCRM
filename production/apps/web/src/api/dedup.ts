import { apiGet, apiPost } from "./client.js";

export type MergeEntityTable = "companies" | "people";

export interface DedupCandidateDto {
  a: Record<string, unknown>;
  b: Record<string, unknown>;
  reason: "cnpj_igual" | "nome_similar" | "email_igual";
  score: number | null;
}

export interface FieldChangeDto {
  field: string;
  winnerValue: unknown;
  loserValue: unknown;
  willChange: boolean;
}

export interface RefCountDto {
  table: string;
  column: string;
  count: number;
  sample: string[];
}

export interface MergePreviewDto {
  rule: string;
  fieldChanges: FieldChangeDto[];
  refCounts: RefCountDto[];
}

/**
 * Deduplicação assistida (doc 14 Fase 7) — cliente de `GET /companies/dedup-candidates`,
 * `GET /companies/:winnerId/merge-preview`, `POST /companies/:winnerId/merge` e os mesmos 3
 * para `people`, mais `POST /entity-merges/:id/undo`. Nunca há um caminho de merge sem passar
 * por `mergePreview` antes — a tela de Duplicatas garante isso na UI, não aqui.
 */
export function listCompanyDedupCandidates(): Promise<DedupCandidateDto[]> {
  return apiGet("/companies/dedup-candidates");
}

export function listPersonDedupCandidates(): Promise<DedupCandidateDto[]> {
  return apiGet("/people/dedup-candidates");
}

export function getCompanyMergePreview(
  winnerId: string,
  loserId: string,
): Promise<MergePreviewDto> {
  return apiGet(`/companies/${winnerId}/merge-preview?loserId=${loserId}`);
}

export function getPersonMergePreview(winnerId: string, loserId: string): Promise<MergePreviewDto> {
  return apiGet(`/people/${winnerId}/merge-preview?loserId=${loserId}`);
}

export function mergeCompanies(winnerId: string, loserId: string): Promise<{ mergeId: string }> {
  return apiPost(`/companies/${winnerId}/merge`, { loserId });
}

export function mergePeople(winnerId: string, loserId: string): Promise<{ mergeId: string }> {
  return apiPost(`/people/${winnerId}/merge`, { loserId });
}

export function undoEntityMerge(mergeId: string): Promise<{ ok: true }> {
  return apiPost(`/entity-merges/${mergeId}/undo`);
}

export interface RecentMergeDto {
  mergeId: string;
  entityTable: MergeEntityTable;
  vencedora: string;
  perdedora: string;
  em: string;
}

export function listRecentMerges(): Promise<RecentMergeDto[]> {
  return apiGet("/entity-merges");
}
