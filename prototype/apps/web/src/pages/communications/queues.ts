import type { Communication, Company } from "mock-data";

/*
 * Filas de `design/comunicacoes-v1.html` (`.col-queues`). "Reuniões" do
 * wireframe foi omitida: doc 05 §6.7/§8.4 escopam Comunicações a e-mail e
 * WhatsApp — misturar reuniões exigiria dado que a fixture não modela como
 * comunicação (decisão local, mesmo espírito do item 8 do doc 08: não fingir
 * dado que não existe).
 */
export type QueueId =
  | "prioridade"
  | "todas"
  | "email"
  | "whatsapp"
  | "nao-associados"
  | "aguardando"
  | "handoffs"
  | "minhas";

export interface QueueDef {
  id: QueueId;
  label: string;
  /** Se ausente, a fila não mostra contador (ex. filtros de canal, que já ficam óbvios pela lista). */
  showCount?: boolean;
}

export const QUEUE_DEFS: QueueDef[] = [
  { id: "prioridade", label: "Prioridade", showCount: true },
  { id: "todas", label: "Todas", showCount: true },
  { id: "email", label: "E-mail" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "nao-associados", label: "Não associados", showCount: true },
  { id: "aguardando", label: "Aguardando", showCount: true },
  { id: "handoffs", label: "Handoffs", showCount: true },
  { id: "minhas", label: "Atribuídas a mim" },
];

export function isUnassociated(communication: Communication): boolean {
  return !communication.relatedCompanyId;
}

export function matchesQueue(
  communication: Communication,
  queueId: QueueId,
  context: { companies: Company[]; currentUserId: string | undefined; claimedByMe: Set<string> },
): boolean {
  switch (queueId) {
    case "prioridade":
      return Boolean(communication.handoff) || communication.status === "novo" || communication.status === "aguardando-resposta";
    case "todas":
      return true;
    case "email":
      return communication.channel === "email";
    case "whatsapp":
      return communication.channel === "whatsapp";
    case "nao-associados":
      return isUnassociated(communication);
    case "aguardando":
      return communication.status === "aguardando-resposta";
    case "handoffs":
      return Boolean(communication.handoff) && !context.claimedByMe.has(communication.id);
    case "minhas": {
      if (context.claimedByMe.has(communication.id)) return true;
      const company = context.companies.find((candidate) => candidate.id === communication.relatedCompanyId);
      return company?.ownerUserId === context.currentUserId;
    }
    default:
      return true;
  }
}
