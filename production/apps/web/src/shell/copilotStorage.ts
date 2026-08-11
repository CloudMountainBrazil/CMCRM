/**
 * Persistência local do copiloto flutuante (Fase 20, doc 12) — mesma estratégia de
 * `theme.ts` (chave prefixada `cmcrm.`, `localStorage` direto, sem lib). Guarda o id da
 * conversa ativa por usuário (chave inclui `userId` porque `localStorage` é por navegador,
 * não por sessão — evita que um usuário reabra a conversa de outro no mesmo dispositivo).
 * Só guarda o id: o conteúdo real (mensagens) sempre vem de
 * `GET /copilot/conversations/:id`, nunca fica só no cliente.
 */
function storageKey(userId: string): string {
  return `cmcrm.copilot.conversationId.${userId}`;
}

export function getStoredCopilotConversationId(userId: string): string | null {
  return localStorage.getItem(storageKey(userId));
}

export function setStoredCopilotConversationId(userId: string, conversationId: string): void {
  localStorage.setItem(storageKey(userId), conversationId);
}

export function clearStoredCopilotConversationId(userId: string): void {
  localStorage.removeItem(storageKey(userId));
}
