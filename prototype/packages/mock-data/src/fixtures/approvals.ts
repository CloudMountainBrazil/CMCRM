import type { Approval } from "../types";

// Fila de aprovações (/app/approvals, doc 05 §5/§9.6/§13). Quatro exemplos
// reais: os 3 tipos de cartão aprovados no wireframe (design/
// reunioes-aprovacoes-v1.html, doc 07 §2.15) — diff de campo, rascunho de
// comunicação, mesclagem de dados — mais o item original da Fase 3 com
// múltiplos itens independentes, base real do cenário "aprovacao-parcial"
// (nº 13) e da interação "aprovar parcialmente" (doc 05 §9.6).
export const approvals: Approval[] = [
  {
    id: "approval-desconto-nova-rota",
    subject: "Desconto adicional — Nova Rota Concessões",
    requestedByUserId: "user-bruno",
    createdAt: "2026-07-28T13:40:00.000Z",
    category: "comerciais",
    relatedOpportunityId: "opp-nova-rota",
    evidence: "Solicitado por Bruno Lima para destravar o fechamento antes do fim do mês.",
    status: "pendente",
    items: [
      { id: "approval-item-desconto-8pct", label: "Desconto de 8% sobre tabela", status: "pendente" },
      { id: "approval-item-prazo-pagamento", label: "Prazo de pagamento estendido para 60 dias", status: "pendente" },
    ],
  },
  {
    id: "approval-atlas-fechamento",
    subject: "Atualizar oportunidade — Atlas Engenharia",
    requestedByAgentName: "Reuniões",
    createdAt: "2026-07-28T20:50:00.000Z",
    category: "comerciais",
    relatedOpportunityId: "opp-expansao-datacenter",
    relatedMeetingId: "meeting-atlas-revisao-proposta",
    diff: [
      { field: "Fechamento", before: "30/08/2026", after: "15/09/2026" },
      { field: "Risco", after: "Aprovação de compras" },
      { field: "Próxima ação", before: "Responder proposta", after: "Envolver compras" },
    ],
    evidence: '"Precisaremos da aprovação de compras antes de fechar…" — e-mail de Carlos Mendes, hoje.',
    status: "pendente",
    items: [{ id: "approval-atlas-fechamento-item", label: "Atualizar campos da oportunidade", status: "pendente" }],
  },
  {
    id: "approval-orion-rascunho-email",
    subject: "Rascunho de e-mail — Orion Telecom",
    requestedByAgentName: "Comunicação",
    createdAt: "2026-07-28T20:38:00.000Z",
    category: "comunicacao",
    relatedCompanyId: "company-orion-telecom",
    evidence:
      '"Olá, gostaria de retomar nossa conversa sobre a proposta de telecom. Podemos agendar uma call esta semana?"',
    primaryActionLabel: "Aprovar e enviar",
    status: "pendente",
    items: [{ id: "approval-orion-rascunho-item", label: "Enviar rascunho de e-mail", status: "pendente" }],
  },
  {
    id: "approval-metrovia-merge",
    subject: "Mesclar empresas duplicadas — Metrovia Mobilidade",
    requestedByAgentName: "Qualidade do CRM",
    createdAt: "2026-07-28T19:55:00.000Z",
    category: "dados",
    relatedCompanyId: "company-metrovia",
    evidence: "Dois registros com mesmo CNPJ e domínio identificados. Selecione qual registro será o principal antes de aprovar.",
    status: "pendente",
    items: [{ id: "approval-metrovia-merge-item", label: "Mesclar registros duplicados", status: "pendente" }],
  },
];
