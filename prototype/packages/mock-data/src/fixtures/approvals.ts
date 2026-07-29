import type { Approval } from "../types";

// Fila de aprovações (/app/approvals, doc 05 §5) — item de exemplo usado
// como base pelo cenário "aprovacao-parcial".
export const approvals: Approval[] = [
  {
    id: "approval-desconto-nova-rota",
    subject: "Desconto adicional — Nova Rota Concessões",
    requestedByUserId: "user-bruno",
    relatedOpportunityId: "opp-nova-rota",
    status: "pendente",
    items: [
      { id: "approval-item-desconto-8pct", label: "Desconto de 8% sobre tabela", status: "pendente" },
      { id: "approval-item-prazo-pagamento", label: "Prazo de pagamento estendido para 60 dias", status: "pendente" },
    ],
  },
];
