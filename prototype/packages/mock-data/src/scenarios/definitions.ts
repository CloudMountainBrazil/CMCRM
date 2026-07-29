import type { Company, Opportunity } from "../types";
import { createSeededRandom, pick } from "./random";
import type { ScenarioDefinition } from "./types";

const SECTORS = ["infraestrutura", "logística", "energia", "telecomunicações", "mineração", "mobilidade urbana"] as const;
const STAGE_IDS = ["novo-lead", "qualificacao", "diagnostico", "proposta-enviada", "negociacao", "ganhas", "perdidas"] as const;
const OWNER_TEAM_PAIRS = [
  { ownerUserId: "user-alvaro", teamId: "team-enterprise" },
  { ownerUserId: "user-marina", teamId: "team-enterprise" },
  { ownerUserId: "user-bruno", teamId: "team-govinfra" },
  { ownerUserId: "user-camila", teamId: "team-presales" },
] as const;

function generateBulkCompaniesAndOpportunities(count: number): { companies: Company[]; opportunities: Opportunity[] } {
  const random = createSeededRandom(2026_07_29);
  const companies: Company[] = [];
  const opportunities: Opportunity[] = [];
  for (let index = 0; index < count; index += 1) {
    const companyId = `company-bulk-${index}`;
    const { ownerUserId, teamId } = pick(random, OWNER_TEAM_PAIRS);
    const sector = pick(random, SECTORS);
    companies.push({
      id: companyId,
      name: `Empresa Demonstração ${index + 1}`,
      sector,
      type: "prospect",
      ownerUserId,
      teamId,
      relationshipStatus: "Em prospecção",
      potential: pick(random, ["alto", "medio", "baixo"] as const),
      origin: "Geração em massa (cenário muitos-registros)",
    });
    opportunities.push({
      id: `opp-bulk-${index}`,
      name: `Oportunidade ${index + 1} — Empresa Demonstração ${index + 1}`,
      companyId,
      pipelineId: "pipeline-vendas-diretas",
      stageId: pick(random, STAGE_IDS),
      ownerUserId,
      teamId,
      origin: "Geração em massa",
      status: "aberta",
      value: Math.round(50000 + random() * 950000),
      currency: "BRL",
      probability: Math.round(random() * 100),
      stakeholders: [],
    });
  }
  return { companies, opportunities };
}

export const scenarioDefinitions: ScenarioDefinition[] = [
  {
    id: "org-nova",
    number: 1,
    label: "Organização recém-criada",
    description:
      "Organização acabou de ser provisionada: sem empresas, pessoas, oportunidades, leads, comunicações ou reuniões; integrações ainda não conectadas.",
    apply: (base) => ({
      ...base,
      organization: { ...base.organization, status: "em-configuracao", activatedAt: undefined },
      economicGroups: [],
      companies: [],
      people: [],
      opportunities: [],
      leads: [],
      communications: [],
      meetings: [],
      tasks: [],
      recommendations: [],
      approvals: [],
      integrations: base.integrations.map((integration) => ({ ...integration, status: "desconectada", lastSyncAt: undefined })),
      aiBudget: { ...base.aiBudget, used: 0, projected: 0, limitReached: false },
    }),
  },
  {
    id: "sincronizacao-inicial",
    number: 2,
    label: "Sincronização inicial",
    description: "Importação inicial de dados de um CRM legado em andamento.",
    apply: (base) => ({
      ...base,
      syncStatus: { inProgress: true, progressPct: 42, source: "CRM legado (planilha + Salesforce export)" },
    }),
  },
  {
    id: "operacao-saudavel",
    number: 3,
    label: "Operação saudável",
    description: "Cenário padrão: dataset completo, sem degradações. Ponto de partida de todos os demais cenários.",
    apply: (base) => base,
  },
  {
    id: "integracao-desconectada",
    number: 4,
    label: "Integração desconectada",
    description: "A integração de WhatsApp Business perdeu a conexão e precisa ser reautorizada.",
    apply: (base) => ({
      ...base,
      integrations: base.integrations.map((integration) =>
        integration.id === "integration-whatsapp"
          ? { ...integration, status: "desconectada", lastSyncAt: undefined }
          : integration,
      ),
    }),
  },
  {
    id: "ia-indisponivel",
    number: 5,
    label: "IA indisponível",
    description: "O provedor de IA está fora do ar; agentes não conseguem processar novas execuções.",
    apply: (base) => ({
      ...base,
      aiAvailability: { available: false, reason: "Provedor de IA fora do ar desde 08:42" },
    }),
  },
  {
    id: "orcamento-ia-atingido",
    number: 6,
    label: "Orçamento de IA atingido",
    description: "O consumo de IA do mês atingiu o limite orçado pela organização.",
    apply: (base) => ({
      ...base,
      aiBudget: { ...base.aiBudget, used: base.aiBudget.limit, projected: Math.round(base.aiBudget.limit * 1.15), limitReached: true },
    }),
  },
  {
    id: "usuario-executivo",
    number: 7,
    label: "Usuário executivo",
    description: "Sessão como Álvaro Sakae (Executivo) — escopo de dados próprio, sem aprovação nem gestão de equipe.",
    apply: (base) => ({
      ...base,
      session: {
        currentUserId: "user-alvaro",
        role: "executivo",
        permissions: { canEdit: true, canApprove: false, canManageTeam: false, dataScope: "propria" },
      },
    }),
  },
  {
    id: "usuario-gestor",
    number: 8,
    label: "Usuário gestor",
    description: "Sessão como Renata Souza (Gestora) — visão de equipe, com aprovação e gestão de time.",
    apply: (base) => ({
      ...base,
      session: {
        currentUserId: "user-renata",
        role: "gestor",
        permissions: { canEdit: true, canApprove: true, canManageTeam: true, dataScope: "equipe" },
      },
    }),
  },
  {
    id: "usuario-visualizador",
    number: 9,
    label: "Usuário visualizador",
    description: "Sessão como Camila Alves em modo somente leitura, com visão da organização inteira — sem editar nem aprovar.",
    apply: (base) => ({
      ...base,
      session: {
        currentUserId: "user-camila",
        role: "visualizador",
        permissions: { canEdit: false, canApprove: false, canManageTeam: false, dataScope: "organizacao" },
      },
    }),
  },
  {
    id: "sem-registros",
    number: 10,
    label: "Tela sem registros",
    description: "Todas as listas do dataset ficam vazias, para validar os estados de vazio (EmptyState) de cada tela.",
    apply: (base) => ({
      ...base,
      companies: [],
      people: [],
      opportunities: [],
      leads: [],
      communications: [],
      threadMessages: [],
      meetings: [],
      tasks: [],
      recommendations: [],
      approvals: [],
      economicGroups: [],
    }),
  },
  {
    id: "muitos-registros",
    number: 11,
    label: "Muitos registros",
    description: "Adiciona um volume grande e determinístico de empresas/oportunidades para validar paginação, ordenação e desempenho percebido.",
    apply: (base) => {
      const { companies, opportunities } = generateBulkCompaniesAndOpportunities(150);
      return { ...base, companies: [...base.companies, ...companies], opportunities: [...base.opportunities, ...opportunities] };
    },
  },
  {
    id: "dados-ambiguos",
    number: 12,
    label: "Dados ambíguos",
    description:
      "O contato desconhecido via WhatsApp passa a ter múltiplas empresas candidatas, disparando o diálogo de associação ambígua.",
    apply: (base) => ({
      ...base,
      leads: base.leads.map((lead) =>
        lead.id === "lead-whatsapp-desconhecido"
          ? {
              ...lead,
              ambiguousMatches: [
                { companyId: "company-horizonte-engenharia", confidence: 0.62 },
                { companyId: "company-nova-rota", confidence: 0.57 },
                { companyId: "company-serra-azul", confidence: 0.41 },
              ],
            }
          : lead,
      ),
    }),
  },
  {
    id: "aprovacao-parcial",
    number: 13,
    label: "Aprovação parcial",
    description: "Um dos itens da solicitação de aprovação foi aprovado e o outro segue pendente.",
    apply: (base) => ({
      ...base,
      approvals: base.approvals.map((approval) =>
        approval.id === "approval-desconto-nova-rota"
          ? {
              ...approval,
              status: "parcial",
              items: approval.items.map((item, index) => (index === 0 ? { ...item, status: "aprovado" } : item)),
            }
          : approval,
      ),
    }),
  },
  {
    id: "conflito-edicao",
    number: 14,
    label: "Conflito de edição",
    description: "A oportunidade Expansão Data Center foi alterada por outro usuário enquanto era editada na sessão atual.",
    apply: (base) => ({
      ...base,
      opportunities: base.opportunities.map((opportunity) =>
        opportunity.id === "opp-expansao-datacenter"
          ? {
              ...opportunity,
              conflict: {
                conflictingUserId: "user-marina",
                field: "value",
                localValue: "R$ 850.000",
                remoteValue: "R$ 880.000",
                detectedAt: "2026-07-28T17:05:00.000Z",
              },
            }
          : opportunity,
      ),
    }),
  },
  {
    id: "mobile",
    number: 15,
    label: "Mobile",
    description:
      "Sem transformação de dados — resolvido por emulação de viewport no Playwright (decisão estrutural 6 do doc 08), não pelo motor de cenários.",
    apply: (base) => base,
  },
  {
    id: "dia-concluido",
    number: 16,
    label: "Dia concluído",
    description:
      "Meu Dia (Fase 6, doc 05 §13): todas as recomendações da IA foram resolvidas, todas as tarefas de hoje foram concluídas e a reunião com a Atlas Engenharia já aconteceu — só resta a reunião interna de forecast.",
    apply: (base) => ({
      ...base,
      recommendations: [],
      tasks: base.tasks.map((task) => ({ ...task, status: "concluida" })),
      communications: base.communications.map((communication) =>
        communication.status === "aguardando-resposta" || communication.status === "novo"
          ? { ...communication, status: "respondido", waitingSinceDays: undefined }
          : communication,
      ),
      meetings: base.meetings.map((meeting) =>
        meeting.id === "meeting-atlas-revisao-proposta"
          ? {
              ...meeting,
              status: "processada",
              summary: "Proposta revisada e aceita; contrato segue para assinatura.",
              actionItems: ["Enviar contrato final assinado"],
            }
          : meeting,
      ),
    }),
  },
];
