import type { Pipeline } from "../types";

// Funil padrão de vendas diretas — doc 01 §7.9, fechado no Gate C (doc 07
// §2.11). IDs de etapa alinhados às colunas já aprovadas no Kanban da Fase 2
// (`Kanban.stories.tsx`), para manter o componente e o dataset consistentes.
export const pipeline: Pipeline = {
  id: "pipeline-vendas-diretas",
  name: "Vendas Diretas",
  description: "Pipeline de referência entregue por padrão às organizações.",
  isDefault: true,
  status: "ativo",
  currency: "BRL",
  stages: [
    {
      id: "novo-lead",
      name: "Novo Lead",
      order: 1,
      type: "aberta",
      description: "Triagem inicial dos contatos que acabaram de chegar do marketing ou prospecção ativa.",
      entryCriteria: "Contato recebido e associado a uma empresa/pessoa.",
      exitTrigger: "O vendedor assume o card e faz a primeira tentativa de contato.",
      suggestedProbability: 10,
    },
    {
      id: "qualificacao",
      name: "Qualificação",
      order: 2,
      type: "aberta",
      description: "Conversa rápida para validar fit, necessidade real, orçamento e autoridade para comprar.",
      entryCriteria: "Primeiro contato realizado.",
      exitTrigger: "Confirmação de interesse e agendamento de uma reunião oficial.",
      suggestedProbability: 25,
    },
    {
      id: "diagnostico",
      name: "Diagnóstico",
      order: 3,
      type: "aberta",
      description:
        "Mergulho na dor do cliente, levantamento de necessidades detalhadas e apresentação de como a solução resolve o problema.",
      entryCriteria: "Reunião de diagnóstico agendada ou realizada.",
      exitTrigger: "O cliente valida a solução e concorda em receber um orçamento detalhado.",
      suggestedProbability: 45,
    },
    {
      id: "proposta-enviada",
      name: "Proposta Enviada",
      order: 4,
      type: "aberta",
      description: "Envio e apresentação formal da proposta comercial, valores e escopo.",
      entryCriteria: "Proposta formal enviada ao cliente.",
      exitTrigger: "O cliente avalia o documento e inicia a discussão de termos.",
      suggestedProbability: 60,
    },
    {
      id: "negociacao",
      name: "Negociação",
      order: 5,
      type: "aberta",
      description: "Tratativa de objeções, alinhamento de prazos, concessão de descontos e aprovações jurídicas.",
      entryCriteria: "Cliente iniciou discussão de termos.",
      exitTrigger: 'O cliente dá o "de acordo" verbal ou recusa a oferta.',
      suggestedProbability: 80,
    },
    {
      id: "ganhas",
      name: "Ganha",
      order: 6,
      type: "ganha",
      tone: "success",
      description: "Fechamento positivo — card sai do fluxo principal.",
      entryCriteria: 'Cliente deu o "de acordo".',
      exitTrigger: "Contrato assinado; passagem para a equipe de CS (fora do escopo da Release 1).",
      suggestedProbability: 100,
    },
    {
      id: "perdidas",
      name: "Perdida",
      order: 7,
      type: "perdida",
      tone: "danger",
      description: "Fechamento negativo — card sai do fluxo principal.",
      entryCriteria: "Cliente recusou a oferta.",
      exitTrigger: "Registro obrigatório do motivo da perda.",
      suggestedProbability: 0,
    },
  ],
};

export const pipelines: Pipeline[] = [pipeline];
