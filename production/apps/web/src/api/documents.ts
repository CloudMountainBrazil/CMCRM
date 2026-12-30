import { apiDownload, apiGet, apiPatch, ApiError } from "./client.js";
import { apiUploadWithProgress } from "./client.js";
import { getActiveUser } from "../auth/sessao.js";
import { API_BASE_URL } from "./base-url.js";

export type DocumentStatus = "enviado" | "processando" | "infectado" | "processado" | "falha";

export interface DocumentDto {
  id: string;
  fileName: string;
  declaredMimeType: string;
  detectedMimeType: string | null;
  sizeBytes: string;
  checksumSha256: string | null;
  status: DocumentStatus;
  scanVerdict: string | null;
  numPages: number | null;
  numChunks: number | null;
  embeddedChunks: number | null;
  totalEmbeddingCostUsd: string | null;
  errorMessage: string | null;
  companyId: string | null;
  companyName: string | null;
  opportunityId: string | null;
  opportunityName: string | null;
  uploadedByUserId: string | null;
  uploadedByUserName: string | null;
  createdAt: string;
  updatedAt: string;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivado some de listagens por padrão. */
  archivedAt?: string | null;
}

export function listDocuments(filter: {
  companyId?: string;
  opportunityId?: string;
  leadId?: string;
  includeArchived?: boolean;
}): Promise<DocumentDto[]> {
  const params = new URLSearchParams();
  if (filter.companyId) params.set("companyId", filter.companyId);
  if (filter.opportunityId) params.set("opportunityId", filter.opportunityId);
  if (filter.leadId) params.set("leadId", filter.leadId);
  if (filter.includeArchived) params.set("includeArchived", "true");
  const query = params.toString();
  return apiGet(`/documents${query ? "?" + query : ""}`);
}

export function getDocument(id: string): Promise<DocumentDto> {
  return apiGet(`/documents/${id}`);
}

/** D-ARQUIVAR — único campo aceito é `archived` (`true` arquiva, `false` desarquiva, só org_admin). */
export function updateDocument(id: string, payload: { archived: boolean }): Promise<DocumentDto> {
  return apiPatch(`/documents/${id}`, payload);
}

/**
 * Upload real com query string para os vínculos (`companyId`/`opportunityId`) — decisão desta
 * fase para não iterar `request.parts()` no backend misturando arquivo+campos de texto
 * (`DocumentsController.upload`, doc 10 §6). `fetch` direto (não `apiUpload()` de `client.ts`,
 * que não aceita query string extra) — mesmo mecanismo de autenticação/erro de `apiUpload`.
 */
export async function uploadDocument(
  file: File,
  filter: { companyId?: string; opportunityId?: string },
): Promise<DocumentDto> {
  const params = new URLSearchParams();
  if (filter.companyId) params.set("companyId", filter.companyId);
  if (filter.opportunityId) params.set("opportunityId", filter.opportunityId);
  const query = params.toString();
  const apiBaseUrl = API_BASE_URL;
  const user = await getActiveUser();
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("file", file);
  const response = await fetch(`${apiBaseUrl}/documents${query ? "?" + query : ""}`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `upload -> ${response.status}`);
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<DocumentDto>;
}

/**
 * Fase 3 (doc 14 §2, escopo 6) — upload de documento com **progresso real** (XHR), para o
 * `FileDropzone`. A versão sem progresso acima continua existindo: ela é usada por caminhos que não
 * mostram barra e não vale reescrevê-los só por simetria.
 *
 * O backend passou a aceitar lote e a aplicar allowlist + limite por organização
 * (`readUploads`/`multipart-upload.ts`); o dropzone envia **um arquivo por requisição** de
 * propósito, porque é o que permite progresso, erro e retry individuais.
 */
export function uploadDocumentWithProgress(
  file: File,
  filter: { companyId?: string; opportunityId?: string; leadId?: string },
  onProgress: (percent: number) => void,
): Promise<DocumentDto> {
  const params = new URLSearchParams();
  if (filter.companyId) params.set("companyId", filter.companyId);
  if (filter.opportunityId) params.set("opportunityId", filter.opportunityId);
  if (filter.leadId) params.set("leadId", filter.leadId);
  const query = params.toString();
  const suffix = query ? `?${query}` : "";
  return apiUploadWithProgress<DocumentDto>(`/documents${suffix}`, file, onProgress);
}

/** Baixa o arquivo pela API, que confere acesso, antivírus e conteúdo antes de entregar. */
export async function downloadDocument(id: string) {
  const { blob, fileName } = await apiDownload(`/documents/${id}/content`);
  const href = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = href;
    link.download = fileName;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
  }
}
