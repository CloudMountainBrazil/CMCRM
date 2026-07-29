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
