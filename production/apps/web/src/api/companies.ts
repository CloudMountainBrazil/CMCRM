import { apiGet, apiPatch, apiPost, apiUpload, apiUploadWithProgress } from "./client.js";

export interface CompanyListItemDto {
  id: string;
  name: string;
  legalName: string | null;
  taxId: string | null;
  domain: string | null;
  sector: string;
  segment: string | null;
  type: string;
  ownerUserId: string | null;
  ownerName: string | null;
  relationshipStatus: string;
  potential: string | null;
  lastInteractionAt: string | null;
  nextAction: string | null;
  tags: string[];
  /** doc 12 Fase 1 — grupo econômico ao qual a empresa pertence, opcional. */
  economicGroupId: string | null;
  economicGroupName: string | null;
  createdAt: string;
}

export interface CompanyDetailDto extends Omit<CompanyListItemDto, "lastInteractionAt"> {
  lastInteractionAt: string | null;
  lastInteractionSummary: string | null;
  origin: string | null;
  /** doc 12 Fase 16 — marcar true dispara enriquecimento automático real de inteligência de conta (contatos + análise de IA). */
  isStrategic: boolean;
  updatedAt: string;
}

export interface CreateCompanyPayload {
  name: string;
  legalName?: string;
  taxId?: string;
  domain?: string;
  sector?: string;
  segment?: string;
  type?: string;
  ownerUserId?: string;
  relationshipStatus?: string;
  potential?: string;
  nextAction?: string;
  origin?: string;
  tags?: string[];
  economicGroupId?: string;
  isStrategic?: boolean;
}

export type UpdateCompanyPayload = Partial<Omit<CreateCompanyPayload, "economicGroupId">> & {
  economicGroupId?: string | null;
};

export interface ImportCompaniesResult {
  imported: number;
  skipped: { row: number; reason: string }[];
}

export function listCompanies(query?: string): Promise<CompanyListItemDto[]> {
  const search = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  return apiGet(`/companies${search}`);
}

export function getCompany(id: string): Promise<CompanyDetailDto> {
  return apiGet(`/companies/${id}`);
}

export function createCompany(payload: CreateCompanyPayload): Promise<CompanyDetailDto> {
  return apiPost("/companies", payload);
}

export function updateCompany(
  id: string,
  payload: UpdateCompanyPayload,
): Promise<CompanyDetailDto> {
  return apiPatch(`/companies/${id}`, payload);
}

export function importCompaniesCsv(file: File): Promise<ImportCompaniesResult> {
  return apiUpload("/companies/import", file);
}

/**
 * Fase 3 (doc 14 §2, escopo 6) — import de CSV com progresso real, para o `FileDropzone`. O backend
 * passou a aplicar allowlist (só CSV) e o limite de upload da organização em vez dos 10MB cravados
 * em `main.ts`.
 */
export function importCompaniesCsvWithProgress(
  file: File,
  onProgress: (percent: number) => void,
): Promise<ImportCompaniesResult> {
  return apiUploadWithProgress<ImportCompaniesResult>("/companies/import", file, onProgress);
}
