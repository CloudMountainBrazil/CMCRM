import type { Approval, ApprovalCategory } from "mock-data";

export const APPROVAL_CATEGORY_LABEL: Record<ApprovalCategory, string> = {
  comerciais: "Comerciais",
  dados: "Dados",
  comunicacao: "Comunicação",
  ia: "IA",
};

export type ApprovalTab = "minhas" | ApprovalCategory | "expiradas";

export const APPROVAL_TABS: { id: ApprovalTab; label: string }[] = [
  { id: "minhas", label: "Minhas" },
  { id: "comerciais", label: "Comerciais" },
  { id: "dados", label: "Dados" },
  { id: "comunicacao", label: "Comunicação" },
  { id: "ia", label: "IA" },
  { id: "expiradas", label: "Expiradas" },
];

export function approvalsForTab(approvals: Approval[], tab: ApprovalTab): Approval[] {
  if (tab === "minhas") return approvals;
  if (tab === "expiradas") return [];
  return approvals.filter((approval) => approval.category === tab);
}

export function requesterLabel(approval: Approval, userName: string | undefined): string {
  if (approval.requestedByAgentName) return `Proposto pelo agente ${approval.requestedByAgentName}`;
  if (userName) return `Solicitado por ${userName}`;
  return "Solicitação";
}
