import { randomUUID } from "node:crypto";
import type { ApprovalGateway, ApprovalRequest } from "../ports.js";

// ApprovalGateway em memória (doc 06 §11.6 "aprovação") - fila de pedidos pendentes por processo.
// No Gate F isto vira uma tabela Postgres + notificação real (a mesma tela "Reuniões +
// Aprovações" do design system já cobre o conceito de UI); aqui o mecanismo é o que importa:
// nenhuma tool com `requiresApproval: true` executa sem um `resolve("approved")` explícito
// registrado ANTES da execução (não depois, não "melhor esforço").
export function createInMemoryApprovalGateway(): ApprovalGateway {
  const requests = new Map<string, ApprovalRequest>();

  return {
    async request(req): Promise<ApprovalRequest> {
      const full: ApprovalRequest = { ...req, id: randomUUID(), status: "pending", createdAt: new Date() };
      requests.set(full.id, full);
      return full;
    },

    async resolve(id, status, resolvedBy): Promise<ApprovalRequest> {
      const existing = requests.get(id);
      if (!existing) throw new Error(`Approval request ${id} não encontrado.`);
      if (existing.status !== "pending") throw new Error(`Approval request ${id} já foi resolvido (status atual: ${existing.status}).`);
      const updated: ApprovalRequest = { ...existing, status, resolvedAt: new Date(), resolvedBy };
      requests.set(id, updated);
      return updated;
    },

    async get(id): Promise<ApprovalRequest | undefined> {
      return requests.get(id);
    },

    // Polling simples - suficiente para provar o mecanismo síncrono num script de teste. Em
    // produção o AgentRuntime rodaria como uma Activity do Temporal (Spike 4) e usaria um Signal
    // para acordar no momento exato da aprovação, sem polling (ver src/workflows/).
    async waitForResolution(id, timeoutMs): Promise<ApprovalRequest> {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const current = requests.get(id);
        if (!current) throw new Error(`Approval request ${id} não encontrado.`);
        if (current.status !== "pending") return current;
        await new Promise((r) => setTimeout(r, 50));
      }
      const timedOut = requests.get(id)!;
      return { ...timedOut, status: "rejected" };
    },
  };
}
