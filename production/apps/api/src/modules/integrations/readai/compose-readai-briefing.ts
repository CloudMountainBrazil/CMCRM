import type {
  ReadaiActionItem,
  ReadaiParticipant,
  ReadaiTopic,
} from "./read-ai-webhook-payload.js";

/**
 * Fase 7 do doc 14 — decisão registrada no fechamento desta fase: em vez de dar ao agente
 * `reunioes` uma tool nova (`get_readai_meeting_details`) e duplicar `AGENT_RUNTIME_CATALOG`
 * entre `apps/api`/`infra/temporal` (os dois precisam ficar em sincronia manualmente, risco
 * real documentado no topo de `infra/temporal/src/ai/agent-catalog.ts`), os dados que o Read.ai
 * manda que NÃO cabem em `briefing_action_items` (participantes, tópicos marcados como
 * objeção) entram como texto legível DENTRO de `briefing_summary`.
 *
 * Isso funciona porque `list_recent_meetings` já devolve `briefingSummary` para o agente, e o
 * prompt do agente `reunioes` já instrui a LLM a extrair `newContacts`/`objections` do TEXTO do
 * resumo real (`agent-catalog.ts`: "se o resumo real da reunião mencionar uma pessoa NOVA... se
 * o resumo real mencionar uma objeção real...") — o mesmo caminho que já funciona para reunião
 * interna passa a funcionar para Read.ai sem tocar no runtime do agente.
 */
export function composeReadaiBriefingSummary(
  summary: string | null,
  participants: ReadaiParticipant[],
  topics: ReadaiTopic[],
): string | null {
  const parts: string[] = [];
  if (summary) parts.push(summary.trim());

  if (participants.length > 0) {
    const lines = participants.map((p) => {
      const details = [p.role, p.email].filter(Boolean).join(", ");
      return details ? `- ${p.name} (${details})` : `- ${p.name}`;
    });
    parts.push(`Participantes (Read.ai):\n${lines.join("\n")}`);
  }

  const objectionTopics = topics.filter((t) => t.isObjection);
  if (objectionTopics.length > 0) {
    parts.push(
      `Tópicos identificados como objeção (Read.ai): ${objectionTopics.map((t) => t.label).join("; ")}`,
    );
  }

  if (parts.length === 0) return null;
  return parts.join("\n\n");
}

export function composeReadaiActionItems(actionItems: ReadaiActionItem[]): string[] | null {
  if (actionItems.length === 0) return null;
  return actionItems.map((item) => (item.assignee ? `${item.text} (${item.assignee})` : item.text));
}
