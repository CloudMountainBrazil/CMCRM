import { apiGet, apiPost } from "./client.js";

export interface ReadAiUnmatchedMeetingDto {
  id: string;
  externalMeetingId: string;
  summary: string | null;
  participants: string[];
  topics: string[];
  actionItems: unknown;
  receivedAt: string;
  createdAt: string;
}

/**
 * Fase 7 do doc 14 — fila de resolução manual das reuniões do Read.ai que o matching automático
 * não conseguiu casar sozinho (`GET/POST /integrations/read-ai/*`).
 */
export function listUnmatchedReadAiMeetings(): Promise<ReadAiUnmatchedMeetingDto[]> {
  return apiGet("/integrations/read-ai/unmatched");
}

export function matchReadAiMeeting(
  id: string,
  payload: { companyId: string; opportunityId?: string },
): Promise<{ id: string }> {
  return apiPost(`/integrations/read-ai/${id}/match`, payload);
}

export function discardReadAiMeeting(id: string): Promise<{ id: string }> {
  return apiPost(`/integrations/read-ai/${id}/discard`);
}
