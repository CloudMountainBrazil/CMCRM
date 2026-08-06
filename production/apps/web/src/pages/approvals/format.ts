import type { ApprovalCategory, ApprovalDto } from "../../api/approvals.js";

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

export function requesterLabel(approval: ApprovalDto): string {
  if (approval.requestedByUserName) return `Solicitado por ${approval.requestedByUserName}`;
  return "Solicitação";
}

export function formatApprovalDate(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
