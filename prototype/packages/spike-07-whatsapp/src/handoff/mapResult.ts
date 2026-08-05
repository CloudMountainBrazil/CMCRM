export type HandoffBridgeResult = { kind: "handled"; replyText: string } | { kind: "handoff"; reason: string };

/**
 * Mapeamento puro e determinístico, sem chamada de rede — testável sem custo de API. A decisão
 * real de quando parar (stoppedReason "handoff") já é tomada pelo AgentRuntime do Spike 5 (ADR
 * 0005 §3.11); esta função só traduz o resultado do runtime para o formato que o canal WhatsApp
 * precisa (resposta automática vs. handoff para humano).
 */
export function mapAgentResultToHandoffDecision(result: { stoppedReason: string; finalText: string }): HandoffBridgeResult {
  if (result.stoppedReason === "handoff") {
    return { kind: "handoff", reason: "Agente de Atendimento Inicial não teve confiança suficiente para decidir sozinho." };
  }
  return { kind: "handled", replyText: result.finalText };
}
