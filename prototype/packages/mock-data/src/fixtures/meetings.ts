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
    scheduledAt: "2026-08-01T14:00:00.000Z",
    status: "agendada",
    attendeeNames: ["Álvaro Sakae", "Carlos Mendes", "Roberto Nunes"],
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
    scheduledAt: "2026-07-31T18:00:00.000Z",
    status: "agendada",
    attendeeNames: ["Renata Souza", "Álvaro Sakae", "Marina Costa", "Bruno Lima"],
  },
];
