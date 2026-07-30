import type { Meeting } from "../types";

// Doc 05 §6.8 — Reuniões. Estados variados (agendada/processada) para dar
// suporte às telas de "Antes/Depois da reunião" da Fase 10.
export const meetings: Meeting[] = [
  {
    id: "meeting-atlas-revisao-proposta",
    title: "Atlas Engenharia — revisão de proposta",
    kind: "externa",
    companyId: "company-atlas-engenharia",
    opportunityId: "opp-expansao-datacenter",
    // 17:00Z = 14:00 em America/Sao_Paulo (UTC-3) — mesma data de referência
    // ("hoje", 28/07/2026) usada por Meu Dia (Fase 6, apps/web/src/pages/today).
    // Corrigido nesta fase: a data original (01/08) caía fora de "hoje",
    // fazendo esta reunião perder a reunião interna (31/07) na ordenação de
    // "Agora" — achado real da validação da Fase 6.
    scheduledAt: "2026-07-28T17:00:00.000Z",
    status: "agendada",
    attendeeNames: ["Álvaro Sakae", "Carlos Mendes", "Roberto Nunes"],
    briefingReady: true,
    // Antes da reunião (Fase 10, doc 05 §9.6 "editar objetivo"/estado "pronto").
    objective: "Validar revisão da proposta e confirmar cronograma.",
    briefingSummary: "Situação: proposta v3 em análise, cliente pediu ajuste de cronograma em +15 dias.",
    briefingParticipants: [
      { name: "Carlos Mendes", role: "Decisor técnico", relationship: "favorável" },
      { name: "Ana Lima", role: "Compras", relationship: "pouco relacionamento" },
    ],
    pendingItems: ["Confirmar prazo de integração", "Entender aprovação de compras"],
    suggestedQuestions: ["Qual é o cronograma interno de aprovação?", "Quem precisa validar a condição comercial?"],
    // Depois da reunião (Fase 10) — pacote de ações propostas pelo processamento por IA.
    // O item "etapa" (kind: "etapa") sempre exige aprovação do gestor ao aplicar
    // (item 50 do doc 08) — é o que sustenta o estado obrigatório "aprovado
    // parcialmente" a partir de uma interação real de "aplicar selecionadas",
    // não de um mecanismo local inventado.
    proposedActions: [
      {
        id: "meeting-atlas-action-tarefa-cronograma",
        label: "Criar tarefa: enviar cronograma",
        kind: "tarefa",
        assignee: "Álvaro",
        due: "30/jul",
        defaultChecked: true,
      },
      {
        id: "meeting-atlas-action-tarefa-compras",
        label: "Criar tarefa: envolver compras",
        kind: "tarefa",
        assignee: "Álvaro",
        due: "31/jul",
        defaultChecked: true,
      },
      {
        id: "meeting-atlas-action-fechamento",
        label: "Atualizar fechamento",
        kind: "campo",
        diffBefore: "30/08/2026",
        diffAfter: "15/09/2026",
        evidence: '"Precisaremos de +15 dias para fechar por causa da aprovação de compras" — Carlos Mendes, na reunião.',
        defaultChecked: true,
      },
      {
        id: "meeting-atlas-action-etapa",
        label: "Alterar etapa: Negociação → Aprovação",
        kind: "etapa",
        evidence: '"Vamos levar para o comitê de compras antes de assinar" — Carlos Mendes, na reunião.',
        requiresApproval: true,
        defaultChecked: true,
      },
      {
        id: "meeting-atlas-action-risco",
        label: "Registrar risco: aprovação de compras",
        kind: "risco",
        defaultChecked: true,
      },
    ],
    followUpDraft:
      "Carlos, confirmamos o novo cronograma com +15 dias. Seguem os próximos passos combinados.",
  },
  {
    id: "meeting-porto-sul-visita-tecnica",
    title: "Porto Sul — visita técnica",
    kind: "externa",
    companyId: "company-porto-sul",
    opportunityId: "opp-porto-sul",
    scheduledAt: "2026-07-14T13:00:00.000Z",
    status: "processada",
    attendeeNames: ["Marina Costa"],
    summary: "Visita técnica concluída; cliente confirmou intenção de fechamento ainda em julho.",
    actionItems: ["Enviar contrato final", "Agendar kickoff de implantação"],
    // Follow-up já enviado (lista de Reuniões mostra "Enviado") — doc 05 §9.6
    // "abrir rascunho" consulta este texto real em modo somente leitura.
    followUpDraft:
      "Marina, confirmamos o cronograma de fechamento discutido na visita. Contrato final e agenda de kickoff seguem em anexo.",
  },
  {
    id: "meeting-forecast-interno",
    title: "Forecast comercial — julho",
    kind: "interna",
    // 19:00Z = 16:00 em America/Sao_Paulo — mesmo dia de referência, depois
    // da reunião com a Atlas (ver comentário acima).
    scheduledAt: "2026-07-28T19:00:00.000Z",
    status: "agendada",
    attendeeNames: ["Renata Souza", "Álvaro Sakae", "Marina Costa", "Bruno Lima"],
  },
];
