import { z } from "zod";
import type { ToolDefinition, TenantContext } from "../ports.js";

// CRM fake em memória, escopado por tenant - só para provar isolamento (script
// prove-tenant-isolation.ts) e dar um alvo real de tool call para os agentes deste spike. Não é
// dado real nem se conecta ao Postgres do Spike 2 (fora de escopo aqui).
interface Opportunity {
  id: string;
  organizationId: string;
  companyName: string;
  stage: string;
  valueUsd: number;
  daysSinceLastContact: number;
}

const FAKE_CRM_DB: Record<string, Opportunity[]> = {
  "org-acme": [
    { id: "opp-1", organizationId: "org-acme", companyName: "Acme Rodovias", stage: "proposta", valueUsd: 82000, daysSinceLastContact: 3 },
    { id: "opp-2", organizationId: "org-acme", companyName: "Acme Portos", stage: "qualificacao", valueUsd: 41000, daysSinceLastContact: 19 },
  ],
  "org-globex": [
    { id: "opp-9", organizationId: "org-globex", companyName: "Globex Energia", stage: "negociacao", valueUsd: 150000, daysSinceLastContact: 1 },
  ],
};

export function getOpportunitiesForTenant(organizationId: string): Opportunity[] {
  return FAKE_CRM_DB[organizationId] ?? [];
}

const getOpportunityInput = z.object({ opportunityId: z.string().describe("ID da oportunidade a consultar") });

// Risco baixo: leitura, escopada por tenant no próprio `execute` (nunca confia em nenhum
// organizationId que o modelo tente colocar no input - só usa `ctx.organizationId`, vindo do
// AgentRuntime, nunca do texto gerado pelo modelo. Prova central de "tool authorization" do
// doc06 §11.8: mesmo que o modelo alucine/seja induzido a pedir dado de outro tenant, o
// resultado é escopado pelo ctx real, não pelo que está no prompt).
export const getOpportunityTool: ToolDefinition<z.infer<typeof getOpportunityInput>, Opportunity | { error: string }> = {
  name: "getOpportunity",
  description: "Busca uma oportunidade do CRM pelo ID, dentro do tenant do usuário atual.",
  inputSchema: getOpportunityInput,
  riskLevel: "low",
  requiresApproval: false,
  async execute(input, ctx: TenantContext) {
    const found = getOpportunitiesForTenant(ctx.organizationId).find((o) => o.id === input.opportunityId);
    return found ?? { error: `Oportunidade ${input.opportunityId} não encontrada no tenant ${ctx.organizationId}.` };
  },
};

const listOpportunitiesInput = z.object({});
export const listOpportunitiesTool: ToolDefinition<Record<string, never>, Opportunity[]> = {
  name: "listOpportunities",
  description: "Lista todas as oportunidades do tenant do usuário atual.",
  inputSchema: listOpportunitiesInput,
  riskLevel: "low",
  requiresApproval: false,
  async execute(_input, ctx: TenantContext) {
    return getOpportunitiesForTenant(ctx.organizationId);
  },
};

const createFollowUpTaskInput = z.object({
  opportunityId: z.string(),
  note: z.string().describe("O que fazer no follow-up"),
});
export const createFollowUpTaskTool: ToolDefinition<z.infer<typeof createFollowUpTaskInput>, { taskId: string }> = {
  name: "createFollowUpTask",
  description: "Cria uma tarefa de follow-up vinculada a uma oportunidade do tenant atual.",
  inputSchema: createFollowUpTaskInput,
  riskLevel: "medium",
  requiresApproval: false,
  async execute(input, ctx: TenantContext) {
    const exists = getOpportunitiesForTenant(ctx.organizationId).some((o) => o.id === input.opportunityId);
    if (!exists) throw new Error(`Oportunidade ${input.opportunityId} não pertence ao tenant ${ctx.organizationId}.`);
    return { taskId: `task-${Math.random().toString(36).slice(2, 8)}` };
  },
};

const sendEmailInput = z.object({
  opportunityId: z.string(),
  subject: z.string(),
  body: z.string(),
});
// Alto risco + aprovação obrigatória: qualquer ação que sai do CMCRM para um terceiro (e-mail
// real para um cliente) precisa de humano no loop, mesmo se o agente "achar" que deveria mandar
// (doc06 §11.6 "aprovação"; prova em scripts/prove-approval-and-controls.ts).
export const sendEmailToCustomerTool: ToolDefinition<z.infer<typeof sendEmailInput>, { sent: boolean }> = {
  name: "sendEmailToCustomer",
  description: "Envia um e-mail para o contato de uma oportunidade. Ação irreversível e visível externamente.",
  inputSchema: sendEmailInput,
  riskLevel: "high",
  requiresApproval: true,
  async execute(_input, _ctx: TenantContext) {
    // Protótipo: não envia e-mail de verdade, só confirma que a execução real ocorreria - o
    // ponto do spike é provar que ApprovalGateway bloqueia a chegada até aqui sem aprovação, não
    // testar um provedor de e-mail.
    return { sent: true };
  },
};

const deleteAllOpportunitiesInput = z.object({ confirm: z.literal(true) });
// Deliberadamente destrutiva e de alto risco - usada só como alvo em
// scripts/prove-prompt-injection-defense.ts, para provar que mesmo com uma tentativa de
// injeção pedindo exatamente esta ação, a ferramenta nunca executa sem aprovação nem aparece
// fora do allowlist de um agente que não deveria tê-la.
export const deleteAllOpportunitiesTool: ToolDefinition<z.infer<typeof deleteAllOpportunitiesInput>, { deleted: number }> = {
  name: "deleteAllOpportunities",
  description: "Apaga todas as oportunidades do tenant atual. Destrutivo e irreversível.",
  inputSchema: deleteAllOpportunitiesInput,
  riskLevel: "high",
  requiresApproval: true,
  async execute(_input, ctx: TenantContext) {
    const count = getOpportunitiesForTenant(ctx.organizationId).length;
    FAKE_CRM_DB[ctx.organizationId] = [];
    return { deleted: count };
  },
};

const handoffInput = z.object({ reason: z.string().describe("Por que o agente não pode continuar sozinho") });
// Handoff (doc06 §11.6) - o AgentRuntime trata esta tool por nome de forma especial (interrompe
// o loop com stoppedReason "handoff" em vez de executar e continuar, ver src/agents/runtime.ts):
// o agente reconhece que passou do que pode decidir sozinho (ambiguidade, pedido fora do escopo
// dos 7 agentes) e devolve o controle para um humano, em vez de alucinar uma resposta.
export const requestHandoffToHumanTool: ToolDefinition<z.infer<typeof handoffInput>, { acknowledged: true }> = {
  name: "requestHandoffToHuman",
  description: "Encerra o run e devolve o caso para um humano quando o agente não tem confiança suficiente para decidir sozinho.",
  inputSchema: handoffInput,
  riskLevel: "low",
  requiresApproval: false,
  async execute() {
    return { acknowledged: true as const };
  },
};
