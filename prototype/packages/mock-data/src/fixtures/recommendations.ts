import type { Recommendation } from "../types";

/*
 * Recomendações da fila de Meu Dia (Fase 6) — vocabulário de IA do doc 05
 * §8.5 (recomendação, evidência, confiança). Sem entidade própria no doc 01
 * §7 (decisão local de protótipo, ver `types/entities.ts`). Os 5 itens
 * seguem o conteúdo do wireframe de referência
 * (`design/app-shell-meu-dia-v1.html`), mas apontam para registros reais do
 * dataset (não texto genérico, doc 05 §18) e, no caso da Atlas Engenharia,
 * para a rota concreta `/app/communications/email-atlas` — é o passo
 * "responder Atlas" do Roteiro A (doc 05 §10).
 */
export const recommendations: Recommendation[] = [
  {
    id: "rec-responder-proposta-atlas",
    title: "Responder proposta",
    priority: "alta",
    reason: "Cliente aguarda resposta há 2 dias",
    evidence:
      "Carlos Mendes (Atlas Engenharia) respondeu à proposta v3 em 27/07 às 13h20 pedindo ajustes antes de seguir. Nenhuma resposta foi enviada desde então.",
    confidence: 0.91,
    actionKind: "responder",
    actionLabel: "Abrir",
    dismissKind: "adiar",
    status: "pendente",
    generatedByAgentId: "agent-comunicacao",
    relatedCompanyId: "company-atlas-engenharia",
    relatedOpportunityId: "opp-expansao-datacenter",
    relatedCommunicationId: "comm-carlos-revisao",
    createdAt: "2026-07-27T13:25:00.000Z",
  },
  {
    id: "rec-confirmar-proximo-passo-orion",
    title: "Confirmar próximo passo",
    priority: "alta",
    reason: "Sem ação registrada há 4 dias",
    evidence:
      "A oportunidade Backbone de fibra — Orion Telecom não tem próxima ação registrada desde 24/07. O agente de Inteligência de Oportunidade recomenda criar uma tarefa de cobrança de retorno.",
    confidence: 0.78,
    actionKind: "criar-tarefa",
    actionLabel: "Criar tarefa",
    dismissKind: "adiar",
    status: "pendente",
    generatedByAgentId: "agent-inteligencia-oportunidade",
    relatedCompanyId: "company-orion-telecom",
    relatedOpportunityId: "opp-orion-telecom",
    createdAt: "2026-07-28T07:00:00.000Z",
  },
  {
    id: "rec-revisar-tarefas-reuniao-metrovia",
    title: "Revisar tarefas da reunião",
    priority: "media",
    reason: "Reunião processada, 3 ações propostas",
    evidence:
      "O agente de Reuniões processou a última interação com a Metrovia Mobilidade e sugeriu 3 tarefas de follow-up para a proposta em andamento — nenhuma foi revisada ainda.",
    confidence: 0.82,
    actionKind: "revisar",
    actionLabel: "Revisar",
    dismissKind: "ignorar",
    status: "pendente",
    generatedByAgentId: "agent-reunioes",
    relatedCompanyId: "company-metrovia",
    relatedOpportunityId: "opp-metrovia",
    createdAt: "2026-07-28T06:30:00.000Z",
  },
  {
    id: "rec-envolver-compras-atlas",
    title: "Envolver a área de compras",
    priority: "media",
    reason: "Risco identificado na Oportunidade 360",
    evidence:
      "O agente de Inteligência de Oportunidade identificou que o decisor financeiro da Atlas Engenharia ainda não foi engajado diretamente na negociação de Expansão Data Center — risco para o fechamento no prazo.",
    confidence: 0.69,
    actionKind: "criar-tarefa",
    actionLabel: "Criar tarefa",
    dismissKind: "adiar",
    status: "pendente",
    generatedByAgentId: "agent-inteligencia-oportunidade",
    relatedCompanyId: "company-atlas-engenharia",
    relatedOpportunityId: "opp-expansao-datacenter",
    createdAt: "2026-07-28T07:10:00.000Z",
  },
  {
    id: "rec-atualizar-decisor-financeiro-porto-sul",
    title: "Atualizar cadastro do decisor financeiro",
    priority: "baixa",
    reason: "Dado ausente identificado pela Qualidade do CRM",
    evidence:
      "O agente de Qualidade do CRM identificou que a Porto Sul Terminais não tem um decisor financeiro cadastrado, apesar da oportunidade estar em fase avançada.",
    confidence: 0.6,
    actionKind: "revisar",
    actionLabel: "Revisar",
    dismissKind: "ignorar",
    status: "pendente",
    generatedByAgentId: "agent-qualidade-crm",
    relatedCompanyId: "company-porto-sul",
    relatedOpportunityId: "opp-porto-sul",
    createdAt: "2026-07-28T05:45:00.000Z",
  },
];
