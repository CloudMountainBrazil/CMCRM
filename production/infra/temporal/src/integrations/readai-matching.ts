/**
 * Fase 7 do doc 14 — helpers puros do matching automático do Read.ai (worker Temporal,
 * `processReadAiMeetingActivity` em `activities.ts`). Duplicado deliberadamente de
 * `apps/api/src/modules/integrations/readai/compose-readai-briefing.ts` (mesmo motivo de
 * sempre: 2 processos independentemente deployáveis, sem pacote de workspace compartilhado) —
 * mantenha os dois em sincronia se a composição do resumo mudar.
 */
export interface ReadaiParticipant {
  name: string;
  email?: string;
  role?: string;
}

export interface ReadaiTopic {
  label: string;
  isObjection?: boolean;
}

export interface ReadaiActionItem {
  text: string;
  assignee?: string;
}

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

/**
 * Domínios distintos, minúsculos, dos participantes com e-mail — exclui webmail público
 * (`PUBLIC_WEBMAIL_DOMAINS`, `imap-sync.ts`, mesma lista reaproveitada do e-mail: um decisor
 * pode aparecer no Read.ai com `@gmail.com` tanto quanto por e-mail, a regra "webmail público
 * nunca vira empresa" é a mesma nos dois canais).
 */
export function extractCandidateDomains(
  participants: ReadaiParticipant[],
  publicWebmailDomains: ReadonlySet<string>,
): string[] {
  const domains = new Set<string>();
  for (const participant of participants) {
    if (!participant.email) continue;
    const domain = participant.email.split("@")[1]?.toLowerCase().trim();
    if (domain && !publicWebmailDomains.has(domain)) domains.add(domain);
  }
  return [...domains];
}
