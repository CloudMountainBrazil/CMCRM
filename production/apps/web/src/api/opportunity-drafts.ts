import { apiGet, apiPost, apiUploadWithProgress } from "./client.js";
import type { DocumentDto, DocumentStatus } from "./documents.js";
import type { CreateOpportunityPayload, OpportunityDetailDto } from "./opportunities.js";

export interface DraftFields {
  name?: string;
  companyName?: string;
  cnpj?: string;
  value?: number;
  auctionDate?: string;
  deadline?: string;
  vertical?: string;
  subvertical?: string;
  description?: string;
  procurementModality?: string;
  procurementSubtype?: string;
  evidence?: Record<string, string>;
  locations?: Record<string, string>;
}
export interface ReviewEdits {
  name: string;
  value: string;
  description: string;
  deadline: string;
  expectedCloseDate: string;
  procurementModality: string;
  procurementSubtype: string;
}
export interface OpportunityDraft {
  review?: { version: number; edits: ReviewEdits } | null;
  id: string;
  fileName: string;
  checksumSha256: string;
  createdAt: string;
  status: DocumentStatus;
  state: "analisando" | "manual" | "revisao";
  fields: DraftFields | null;
  note: string | null;
  matchedCompany: { id: string; name: string } | null;
}
const path = "/documents/opportunity-drafts";
export function startDraft(file: File, progress: (p: number) => void) {
  return apiUploadWithProgress<DocumentDto>(path, file, progress);
}
export function listDrafts(id?: string) {
  return apiGet<OpportunityDraft[]>(id ? `${path}?id=${encodeURIComponent(id)}` : path);
}
export function confirmDraft(
  draft: OpportunityDraft,
  payload: CreateOpportunityPayload &
    Pick<DraftFields, "description" | "deadline" | "procurementModality" | "procurementSubtype">,
  distinctFrom?: string[],
  chave?: string,
) {
  return apiPost<OpportunityDetailDto>(
    `${path}/${draft.id}/confirm`,
    {
      ...payload,
      distinctFrom,
      checksumSha256: draft.checksumSha256,
      ...(draft.review ? { reviewVersion: draft.review.version } : {}),
      confirmed: true,
    },
    chave,
  );
}

export function saveDraftReview(draft: OpportunityDraft, edits: ReviewEdits) {
  return apiPost<{ version: number }>(path + "/" + draft.id + "/review", {
    ...edits,
    checksumSha256: draft.checksumSha256,
    version: draft.review?.version ?? 0,
  });
}
