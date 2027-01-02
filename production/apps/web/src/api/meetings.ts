import { apiGet, apiPatch, apiPost, ApiError, redirecionarSeForGateDeSessao } from "./client.js";
import { getActiveUser } from "../auth/sessao.js";
import { API_BASE_URL } from "./base-url.js";

export type MeetingKind = "interna" | "externa";
export type MeetingStatus = "agendada" | "processando" | "processada" | "falha";

export interface MeetingDto {
  id: string;
  title: string;
  kind: MeetingKind;
  scheduledAt: string;
  attendeeNames: string[];
  status: MeetingStatus;
  /** R4-3-005: o que aconteceu com a reunião; `status` é o processamento da gravação. */
  situation?: "agendada" | "realizada" | "nao_realizada" | "cancelada";
  companyId: string | null;
  companyName: string | null;
  opportunityId: string | null;
  opportunityName: string | null;
  recordingStorageKey: string | null;
  transcriptText: string | null;
  transcriptProvider: string | null;
  briefingSummary: string | null;
  briefingActionItems: string[] | null;
  processingError: string | null;
  createdByUserId: string | null;
  createdByUserName: string | null;
  createdAt: string;
  updatedAt: string;
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `null` é o estado normal; arquivada some de listagens por padrão. */
  archivedAt?: string | null;
}

export interface CreateMeetingPayload {
  title: string;
  kind: MeetingKind;
  scheduledAt: string;
  attendeeNames?: string[];
  companyId?: string;
  opportunityId?: string;
}

export function listMeetings(
  filter: { companyId?: string; opportunityId?: string; includeArchived?: boolean } = {},
): Promise<MeetingDto[]> {
  const params = new URLSearchParams();
  if (filter.companyId) params.set("companyId", filter.companyId);
  if (filter.opportunityId) params.set("opportunityId", filter.opportunityId);
  if (filter.includeArchived) params.set("includeArchived", "true");
  const query = params.toString();
  return apiGet(`/meetings${query ? "?" + query : ""}`);
}

export interface UpdateMeetingPayload {
  /** D-ARQUIVAR — `true` arquiva, `false` desarquiva (só org_admin). */
  archived?: boolean;
  title?: string;
  scheduledAt?: string;
  attendeeNames?: string[];
  /** `updatedAt` lido pela tela: 409 se outra pessoa gravou depois. */
  expectedUpdatedAt?: string;
}

export function updateMeeting(id: string, payload: UpdateMeetingPayload): Promise<MeetingDto> {
  return apiPatch(`/meetings/${id}`, payload);
}

export function getMeeting(id: string): Promise<MeetingDto> {
  return apiGet(`/meetings/${id}`);
}

/** Fase 7 do doc 14 — dupla análise (CMCRM + Read.ai) para a MESMA reunião. */
export interface MeetingReadaiComparisonDto {
  meetingId: string;
  cmcrm: { summary: string | null; actionItems: string[] };
  readai: {
    summary: string | null;
    actionItems: string[];
    participants: string[];
    topics: string[];
    receivedAt: string;
  };
}

/** 404 quando não há dupla análise para esta reunião — o chamador trata como "sem comparação", não como erro. */
export function getMeetingReadaiComparison(id: string): Promise<MeetingReadaiComparisonDto> {
  return apiGet(`/meetings/${id}/readai-comparison`);
}

export function createMeeting(payload: CreateMeetingPayload, chave?: string): Promise<MeetingDto> {
  return apiPost("/meetings", payload, chave);
}

/** Upload real da gravação — dispara transcrição + briefing reais via Temporal (doc 10 §3 Fase 6). */
export async function uploadMeetingRecording(meetingId: string, file: File): Promise<MeetingDto> {
  const apiBaseUrl = API_BASE_URL;
  const user = await getActiveUser();
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("file", file);
  const response = await fetch(`${apiBaseUrl}/meetings/${meetingId}/recording`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `upload -> ${response.status}`);
    redirecionarSeForGateDeSessao(response.status, body, "POST");
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<MeetingDto>;
}

/**
 * Fase 7 do doc 14 — `POST /opportunities/:id/voice-note`. Reusa o MESMO pipeline de reunião
 * (scan ClamAV + transcrição + briefing real + gatilho do agente Reuniões) — a resposta é uma
 * reunião real (`record_kind: 'nota_voz'`), mesmo formato de `uploadMeetingRecording`.
 */
export async function uploadOpportunityVoiceNote(
  opportunityId: string,
  file: Blob,
  fileName: string,
): Promise<MeetingDto> {
  const apiBaseUrl = API_BASE_URL;
  const user = await getActiveUser();
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("file", file, fileName);
  const response = await fetch(`${apiBaseUrl}/opportunities/${opportunityId}/voice-note`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `upload -> ${response.status}`);
    redirecionarSeForGateDeSessao(response.status, body, "POST");
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<MeetingDto>;
}
