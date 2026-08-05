import { graphRequest } from "../graph/httpClient.js";
import { resolveMailboxResourcePath, type MailboxScope } from "../mailbox/sharedMailboxPolicy.js";

export interface GraphEvent {
  id: string;
  subject: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
}

/** Doc 06 §22 "calendar" — mesmo padrão do Spike 8 (eventos, não só leitura, para permitir
 * agendar reunião a partir do CRM). PENDENTE de execução real: precisa de access token real. */
export async function listEvents(accessToken: string, scope: MailboxScope): Promise<{ events: GraphEvent[] }> {
  const response = await graphRequest<{ value: GraphEvent[] }>({
    accessToken,
    path: resolveMailboxResourcePath(scope, "/events"),
  });
  return { events: response.value };
}

export async function createEvent(accessToken: string, scope: MailboxScope, event: Omit<GraphEvent, "id">): Promise<GraphEvent> {
  return graphRequest<GraphEvent>({
    accessToken,
    method: "POST",
    path: resolveMailboxResourcePath(scope, "/events"),
    body: event,
  });
}
