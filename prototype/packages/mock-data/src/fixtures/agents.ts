import type { Agent, AIBudget, Integration } from "../types";

// Doc 05 §6.9 — Agentes.
export const agents: Agent[] = [
  { id: "agent-assistente-comercial", name: "Assistente Comercial", version: "v4", kind: "autonomo", status: "publicado" },
  { id: "agent-comunicacao", name: "Comunicação", version: "v7", kind: "autonomo", status: "publicado" },
  { id: "agent-reunioes", name: "Reuniões", version: "v3", kind: "autonomo", status: "publicado" },
  { id: "agent-inteligencia-oportunidade", name: "Inteligência de Oportunidade", version: "v2", kind: "autonomo", status: "publicado" },
  { id: "agent-atendimento-inicial", name: "Atendimento Inicial", version: "v5", kind: "autonomo", status: "publicado" },
  { id: "agent-qualidade-crm", name: "Qualidade do CRM", version: "v1", kind: "assistivo", status: "publicado" },
  { id: "agent-gestor-comercial", name: "Gestor Comercial", version: "v1", kind: "assistivo", status: "publicado" },
];

// Doc 05 §5 — rotas de integração (/app/admin/integrations/{google,microsoft,whatsapp}).
export const integrations: Integration[] = [
  { id: "integration-google", name: "Google Workspace", provider: "google", status: "conectada", lastSyncAt: "2026-07-28T06:00:00.000Z" },
  { id: "integration-microsoft", name: "Microsoft 365", provider: "microsoft", status: "conectada", lastSyncAt: "2026-07-28T06:00:00.000Z" },
  { id: "integration-whatsapp", name: "WhatsApp Business API", provider: "whatsapp", status: "conectada", lastSyncAt: "2026-07-28T06:00:00.000Z" },
];

export const aiBudget: AIBudget = {
  currency: "BRL",
  period: "mensal",
  limit: 5000,
  used: 2150,
  projected: 3800,
  limitReached: false,
};
