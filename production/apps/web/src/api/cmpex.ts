import { apiGet, apiPost } from "./client.js";

export interface CmpexPendingEventDto {
  id: string;
  event_type: string;
  state: string;
  attempts: number;
  last_error_code: string | null;
  occurred_at: string;
}

export function getCmpexOutbox(): Promise<{ pendentes: CmpexPendingEventDto[] }> {
  return apiGet("/integrations/cmpex/outbox");
}

export function resumeCmpexEvent(id: string): Promise<unknown> {
  return apiPost(`/integrations/cmpex/outbox/${id}/resume`);
}
