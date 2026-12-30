import { apiGet, apiPatch, apiPost, apiUpload } from "./client.js";

export type MeetingSituation = "agendada" | "realizada" | "nao_realizada" | "cancelada";

export interface MeetingFileDto {
  id: string;
  fileName: string;
  status: string;
  scanVerdict: string | null;
  note: string | null;
}

export interface MeetingSuggestionDto {
  id: string;
  tipo: "nossa" | "cliente" | "cumprida";
  titulo: string;
  trecho: string;
  fonte: string;
  responsavelDito: string | null;
  responsavelUserId: string | null;
  prazo: string | null;
  prazoDito: string | null;
}

export interface MeetingTaskDto {
  id: string;
  title: string;
  status: string;
  dueAt: string | null;
  assigneeName: string | null;
  suggestionId: string | null;
}

export interface MeetingRecordDto {
  situation: MeetingSituation;
  outcome: string;
  notesText: string;
  updatedAt: string;
  files: MeetingFileDto[];
  hasText: boolean;
  analysis: { generatedAt: string; stale: boolean; items: MeetingSuggestionDto[] } | null;
  tasks: MeetingTaskDto[];
}

export const getMeetingRecord = (id: string): Promise<MeetingRecordDto> =>
  apiGet(`/meetings/${id}/record`);

export const saveMeetingRecord = (
  id: string,
  payload: {
    situation: MeetingSituation;
    outcome: string;
    notesText: string;
    expectedUpdatedAt: string;
  },
): Promise<MeetingRecordDto> => apiPatch(`/meetings/${id}/record`, payload);

export const uploadMeetingFile = (id: string, file: File): Promise<MeetingRecordDto> =>
  apiUpload(`/meetings/${id}/files`, file);

export const getMeetingFileUrl = (id: string, fileId: string): Promise<{ url: string }> =>
  apiGet(`/meetings/${id}/files/${fileId}/download-url`);

export const analyzeMeeting = (id: string): Promise<MeetingRecordDto> =>
  apiPost(`/meetings/${id}/actions/analyze`);

export const confirmMeetingActions = (
  id: string,
  items: { suggestionId: string; title: string; assigneeUserId?: string; dueAt?: string }[],
): Promise<MeetingRecordDto> => apiPost(`/meetings/${id}/actions/confirm`, { items });
