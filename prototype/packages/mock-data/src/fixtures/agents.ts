import type { Agent, AgentDetail, AgentMonthlyCost, AIBudget, Integration, WhatsappNumber } from "../types";

/*
 * Doc 05 §6.9 — Agentes. Doc 05 §13 exige 3 estados de agente (rascunho/
 * publicado/teste) além de "limite" (Fase 12, derivado de
 * `AIBudget.limitReached`, já real via cenário "orcamento-ia-atingido" —
 * sem precisar de mecanismo novo, mesmo raciocínio do item 57). Os 7
 * agentes da Release 1 (doc 01 §10.2) não incluem um 8º agente em
 * rascunho — em vez de inventar um, os 2 agentes assistivos (v1, os mais
 * novos) cobrem rascunho/teste com dado real: Qualidade do CRM ainda não
 * foi publicado (rascunho) e Gestor Comercial está em piloto com um grupo
 * restrito de gestores antes do rollout completo (teste).
 */
export const agents: Agent[] = [
  { id: "agent-assistente-comercial", name: "Assistente Comercial", version: "v4", kind: "autonomo", status: "publicado" },
  { id: "agent-comunicacao", name: "Comunicação", version: "v7", kind: "autonomo", status: "publicado" },
  { id: "agent-reunioes", name: "Reuniões", version: "v3", kind: "autonomo", status: "publicado" },
  { id: "agent-inteligencia-oportunidade", name: "Inteligência de Oportunidade", version: "v2", kind: "autonomo", status: "publicado" },
  { id: "agent-atendimento-inicial", name: "Atendimento Inicial", version: "v5", kind: "autonomo", status: "publicado" },
  { id: "agent-qualidade-crm", name: "Qualidade do CRM", version: "v1", kind: "assistivo", status: "rascunho" },
  { id: "agent-gestor-comercial", name: "Gestor Comercial", version: "v1", kind: "assistivo", status: "teste" },
];

/*
 * Custo mensal por agente (Fase 12, IA → Visão geral, doc 07 §2.17,
 * wireframe seção `ia-visao`) — os 4 cartões reais do wireframe, cuja soma
 * (1.240+86+410+120 execuções, R$198+142+51+21) bate exatamente com
 * `aiBudget.used` (R$412,00) abaixo, mantendo os dois números consistentes
 * entre si.
 */
export const agentMonthlyCosts: AgentMonthlyCost[] = [
  { agentId: "agent-comunicacao", executions: 1240, costBRL: 198 },
  { agentId: "agent-reunioes", executions: 86, costBRL: 142 },
  { agentId: "agent-assistente-comercial", executions: 410, costBRL: 51 },
  { agentId: "agent-atendimento-inicial", executions: 120, costBRL: 21 },
];

/*
 * Detalhe completo do agente "Comunicação" para o editor (Fase 12,
 * wireframe `administracao-setup-v1.html` seção `agente-editor`) — único
 * agente com editor nesta fase (rota nomeada, mesmo padrão de
 * `AdminIntegrationDetailPage` na Fase 11). v8 rascunho é o estado inicial
 * (ainda não publicada); publicar promove v8 a "publicada" e arquiva v7.
 */
export const communicationAgentDetail: AgentDetail = {
  agentId: "agent-comunicacao",
  role: "Resume, associa e prepara respostas de e-mail e WhatsApp",
  instructions:
    "Você ajuda o vendedor a manter as conversas em dia, resumindo mensagens, sugerindo rascunhos alinhados à memória do cliente e nunca enviando nada sem aprovação.",
  model: "OpenAI · gpt-4.1",
  credential: "CloudMountain Produção",
  tools: [
    { name: "Ler conversa", riskLabel: "Baixo risco", enabled: true },
    { name: "Buscar empresa", riskLabel: "Baixo risco", enabled: true },
    { name: "Criar rascunho", riskLabel: "Requer revisão", enabled: true },
    { name: "Enviar e-mail", riskLabel: "Alto risco · não permitido no padrão", enabled: false },
    { name: "Alterar oportunidade", riskLabel: "Requer aprovação", enabled: false },
  ],
  budgetPerRunBRL: 0.5,
  maxSteps: 8,
  knowledge: [
    { name: "Política comercial — descontos e prazos", active: true },
    { name: "Catálogo de produtos", active: true },
    { name: "Perguntas frequentes — suporte técnico", active: true },
  ],
  autonomy: [
    { name: "Rascunho de e-mail", mode: "aprovacao-previa" },
    { name: "Rascunho de WhatsApp", mode: "aprovacao-previa" },
    { name: "Associação inequívoca", mode: "automatica-reversivel" },
  ],
  versions: [
    { version: "v8", status: "rascunho" },
    { version: "v7", status: "publicada", publishedBy: "Fernanda Rocha", publishedAt: "2026-07-20T00:00:00.000Z" },
    { version: "v6", status: "arquivada", publishedBy: "Fernanda Rocha", publishedAt: "2026-07-02T00:00:00.000Z" },
  ],
};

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

/*
 * Franquia Enterprise + consumo do mês (Fase 12, doc 07 §2.17, wireframe
 * seção `ia-visao`): "Gasto até agora (18 de 31 dias): R$412,00",
 * "Projeção para o fim do mês: ≈R$710,00", "Franquia do plano Enterprise:
 * R$1.000,00/mês". `used` bate com a soma de `agentMonthlyCosts` acima.
 * Valores anteriores (limit 5000/used 2150/projected 3800) eram
 * placeholder da Fase 3, nunca exibidos em nenhuma tela até esta fase —
 * substituídos para fidelidade ao wireframe, sem risco de regressão visual.
 */
export const aiBudget: AIBudget = {
  currency: "BRL",
  period: "mensal",
  limit: 1000,
  used: 412,
  projected: 710,
  limitReached: false,
  daysElapsed: 18,
  daysInMonth: 31,
};
