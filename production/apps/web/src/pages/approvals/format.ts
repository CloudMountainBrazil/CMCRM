import type { ApprovalCategory, ApprovalDto } from "../../api/approvals.js";
import { formatEventDateTime } from "../../shared/datetime.js";

export const APPROVAL_CATEGORY_LABEL: Record<ApprovalCategory, string> = {
  comerciais: "Comerciais",
  dados: "Dados",
  comunicacao: "Comunicação",
  ia: "IA",
};

export type ApprovalTab = "todas" | ApprovalCategory;

export const APPROVAL_TABS: { id: ApprovalTab; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "comerciais", label: "Comerciais" },
  { id: "dados", label: "Dados" },
  { id: "comunicacao", label: "Comunicação" },
  { id: "ia", label: "IA" },
];

export function approvalsForTab(approvals: ApprovalDto[], tab: ApprovalTab): ApprovalDto[] {
  if (tab === "todas") return approvals;
  return approvals.filter((approval) => approval.category === tab);
}

/**
 * Fase 3 (doc 12): auditoria de fidelidade encontrou aprovações originadas por agente de IA
 * (categoria "ia") mostrando "Solicitação" genérica — o protótipo mostra "Proposto pelo
 * agente {nome}" (`requestedByAgentName`, mock), e o dado real equivalente (`payload.agentKey`,
 * já presente em `ApprovalItemAiPayload`, Fase 10 do Gate F) só não estava sendo lido aqui.
 * Mostra a chave crua do agente (ex. "qualidade-crm"), mesma convenção já usada em produção
 * para identificar agente ao usuário (`AdminAiRunsPage`, `{run.agentKey}`) — sem buscar o
 * catálogo (`GET /ai/agents`) só para este rótulo.
 */
export function requesterLabel(approval: ApprovalDto): string {
  if (approval.requestedByUserName) return `Solicitado por ${approval.requestedByUserName}`;
  const agentKey = approval.items.find((item) => item.payload?.agentKey)?.payload?.agentKey;
  if (agentKey) return `Proposto pelo agente ${agentKey}`;
  return "Solicitação";
}

/**
 * Fase 2 (doc 18 §2 item 4, achado real): `created_at` é `timestamptz` (migrations
 * 0011/0042) e esta função não especificava fuso — caía no fuso do navegador. Corrigido
 * delegando a `formatEventDateTime` (`shared/datetime.ts`), ancorada em América/São Paulo.
 */
export function formatApprovalDate(iso: string): string {
  return formatEventDateTime(iso);
}

const aDecidir = (a: ApprovalDto) => a.status === "pendente" || a.status === "parcial";

/**
 * Pendentes antes dos decididos. O pedido que a pessoa acabou de decidir fica onde estava:
 * descendo para o fim, ela não via o resultado do próprio clique.
 */
export function ordenarFila(
  approvals: ApprovalDto[],
  decididosAgora: ReadonlySet<string>,
): ApprovalDto[] {
  const noTopo = (a: ApprovalDto) => aDecidir(a) || decididosAgora.has(a.id);
  return [...approvals.filter(noTopo), ...approvals.filter((a) => !noTopo(a))];
}
