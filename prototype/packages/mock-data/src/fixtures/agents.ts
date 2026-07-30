import type { Agent, AIBudget, Integration, WhatsappNumber } from "../types";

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

/*
 * Doc 05 §5 — rotas de integração (/app/admin/integrations/{google,microsoft,whatsapp}).
 * Fase 11 estendeu de 3 para 6 entradas, cobrindo os 6 cartões do wireframe
 * (`design/administracao-setup-v1.html`, seção `integracoes`). Estado
 * "atenção" (doc 05 §13) é derivado de `warningExpiresInDays` presente
 * sobre `status: "conectada"` — sem precisar de um 4º valor no tipo
 * `IntegrationStatus`; nenhuma integração real do dataset começa em "erro"
 * (nenhum wireframe mostra esse badge) — o Roteiro F usa o mecanismo local
 * `?integrationError=1` sobre a rota do Google, mesma disciplina de
 * `?processError=1` (Fase 10, item 51).
 */
export const integrations: Integration[] = [
  {
    id: "integration-google",
    name: "Google Workspace",
    provider: "google",
    status: "conectada",
    lastSyncAt: "2026-07-28T06:00:00.000Z",
    meta: "Conta de Álvaro · Gmail + Calendar",
  },
  {
    id: "integration-microsoft",
    name: "Microsoft 365",
    provider: "microsoft",
    status: "desconectada",
    meta: "Nenhuma conta conectada ainda.",
  },
  {
    id: "integration-whatsapp",
    name: "WhatsApp comercial",
    provider: "whatsapp",
    status: "conectada",
    lastSyncAt: "2026-07-28T06:00:00.000Z",
    meta: "Modelo híbrido: número de equipe para novos contatos + número pessoal por vendedor para contas em carteira.",
  },
  {
    id: "integration-presales-compliance",
    name: "PreSales Compliance Platform",
    provider: "presales",
    status: "conectada",
    lastSyncAt: "2026-07-27T09:00:00.000Z",
    meta: "Reconecte para evitar interrupção.",
    warningExpiresInDays: 5,
  },
  {
    id: "integration-receita-federal",
    name: "Pesquisa de empresas — Receita Federal",
    provider: "receita-federal",
    status: "conectada",
    lastSyncAt: "2026-07-28T06:00:00.000Z",
    meta: "Provedor base, sempre disponível.",
  },
  {
    id: "integration-econodata",
    name: "Enriquecimento comercial (Econodata)",
    provider: "econodata",
    status: "desconectada",
    meta: "Opcional — adiciona porte, faturamento estimado e tecnologia.",
  },
];

// Doc 01 §12.1 (modelo híbrido de números), doc 07 §2.17 — exemplo real do wireframe.
export const whatsappNumbers: WhatsappNumber[] = [
  { id: "wa-numero-equipe", phoneMasked: "+55 11 ****-1234", kind: "equipe", teamLabel: "Fila · Enterprise", status: "conectada" },
  { id: "wa-numero-alvaro", phoneMasked: "+55 11 ****-5521", kind: "pessoal", ownerUserId: "user-alvaro", status: "conectada" },
  { id: "wa-numero-marina", phoneMasked: "+55 11 ****-8890", kind: "pessoal", ownerUserId: "user-marina", status: "desconectada" },
];

export const aiBudget: AIBudget = {
  currency: "BRL",
  period: "mensal",
  limit: 5000,
  used: 2150,
  projected: 3800,
  limitReached: false,
};
