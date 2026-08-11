import { apiGet, apiPost } from "./client.js";

export type CopilotRunStatus = "em_execucao" | "concluido" | "erro";

export interface CopilotConversationSummary {
  id: string;
  title: string | null;
  updatedAt: string;
}

export type CopilotMessageRole = "user" | "assistant";

export interface CopilotMessage {
  id: string;
  role: CopilotMessageRole;
  content: string;
  createdAt: string;
}

export interface CopilotConversationDetail {
  id: string;
  title: string | null;
  messages: CopilotMessage[];
}

export interface CreateCopilotConversationResult {
  id: string;
  title: string | null;
  createdAt: string;
}

export interface SendCopilotMessageResult {
  runId: string;
}

export interface CopilotRun {
  status: CopilotRunStatus;
}

/**
 * Cliente do copiloto flutuante (Fase 20, doc 12). Contrato definido em paralelo pelo
 * backend (`apps/api` — não tocado por este agente): conversas do usuário logado, envio
 * assíncrono de mensagem (retorna `runId`) e polling do status do run até sair de
 * `"em_execucao"`. Mesmo padrão de `apiGet`/`apiPost` já usado pelo resto do frontend
 * (`api/leads.ts`, `api/today.ts` etc.) — sem cliente HTTP dedicado.
 */
export function listCopilotConversations(): Promise<CopilotConversationSummary[]> {
  return apiGet("/copilot/conversations");
}

export function createCopilotConversation(
  title?: string,
): Promise<CreateCopilotConversationResult> {
  return apiPost("/copilot/conversations", title ? { title } : {});
}

export function getCopilotConversation(id: string): Promise<CopilotConversationDetail> {
  return apiGet(`/copilot/conversations/${id}`);
}

export function sendCopilotMessage(
  conversationId: string,
  content: string,
): Promise<SendCopilotMessageResult> {
  return apiPost(`/copilot/conversations/${conversationId}/messages`, { content });
}

export function getCopilotRun(runId: string): Promise<CopilotRun> {
  return apiGet(`/copilot/runs/${runId}`);
}
