import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiApprovalDecisionListener } from "../../src/modules/ai-agents/ai-approval-decision.listener.js";

/**
 * Testes de PROTEÇÃO (não de refatoração) — R12/CMCRM-P1-014: este arquivo tem 68/15 de
 * complexidade cognitiva, decisão automática de aprovação por IA (risco de negócio real),
 * e a regra explícita da Fase 2 é "sem teste, não mexe". Cobre os 5 `actionType` reais do
 * catálogo + os 2 achados de segurança já corrigidos nele (precedência de
 * `relatedOpportunityId` sobre `actionArgs.opportunityId`, verificação de e-mail do
 * remetente real antes de aplicar `contactUpdate`) como REGRESSÃO — se uma refatoração
 * futura reintroduzir qualquer um dos dois bugs originais, estes testes devem quebrar.
 */
function makeEvent(overrides: Record<string, unknown> = {}) {
  return {
    tenantContext: { organizationId: "org-1" },
    viewerEmail: "vendedor@teste.com",
    approvalId: "approval-1",
    itemId: "item-1",
    decision: "aprovado" as const,
    payload: { aiRunId: "run-1", actionType: "create_task", actionArgs: {} },
    relatedLeadId: null,
    relatedOpportunityId: null,
    relatedCompanyId: null,
    ...overrides,
  };
}

function makeServices() {
  return {
    aiRuns: { complete: vi.fn().mockResolvedValue(undefined) },
    tasks: { create: vi.fn().mockResolvedValue({ id: "task-1" }) },
    leads: {
      update: vi.fn().mockResolvedValue({ id: "lead-1" }),
      setAiSuggestionPending: vi.fn().mockResolvedValue(undefined),
    },
    opportunities: {
      findById: vi.fn().mockResolvedValue({ id: "opp-1", risks: [] }),
      update: vi.fn().mockResolvedValue({ id: "opp-1" }),
    },
    communications: {
      findLatestByCompany: vi
        .fn()
        .mockResolvedValue({ id: "comm-1", contactEmail: "contato@empresa.com" }),
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
    people: { applyApprovedContactField: vi.fn().mockResolvedValue({ id: "person-1" }) },
  };
}

function makeListener(services: ReturnType<typeof makeServices>) {
  return new AiApprovalDecisionListener(
    services.aiRuns as never,
    services.tasks as never,
    services.leads as never,
    services.opportunities as never,
    services.communications as never,
    services.people as never,
  );
}

describe("AiApprovalDecisionListener", () => {
  let services: ReturnType<typeof makeServices>;
  let listener: AiApprovalDecisionListener;

  beforeEach(() => {
    services = makeServices();
    listener = makeListener(services);
  });

  it("sem aiRunId no payload: não chama nenhum serviço de efeito", async () => {
    await listener.handle(makeEvent({ payload: {} }));
    expect(services.aiRuns.complete).not.toHaveBeenCalled();
    expect(services.tasks.create).not.toHaveBeenCalled();
  });

  it("decisão 'rejeitado': só marca o ai_run como rejeitado, nenhum efeito real executado", async () => {
    await listener.handle(makeEvent({ decision: "rejeitado" }));
    expect(services.aiRuns.complete).toHaveBeenCalledWith({ organizationId: "org-1" }, "run-1", {
      status: "rejeitado",
    });
    expect(services.tasks.create).not.toHaveBeenCalled();
  });

  describe("actionType create_task", () => {
    it("cria a tarefa real e marca ai_run como executado", async () => {
      await listener.handle(
        makeEvent({
          payload: {
            aiRunId: "run-1",
            actionType: "create_task",
            actionArgs: { title: "Ligar pro cliente" },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledWith(
        { organizationId: "org-1" },
        "vendedor@teste.com",
        expect.objectContaining({ title: "Ligar pro cliente", origin: "ia" }),
      );
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        { organizationId: "org-1" },
        "run-1",
        expect.objectContaining({ status: "executado" }),
      );
    });

    it("CMCRM-P3-010 (Fase 3): relatedOpportunityId (dado confiável) tem precedência sobre actionArgs.opportunityId (controlado pelo LLM)", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-confiavel",
          payload: {
            aiRunId: "run-1",
            actionType: "create_task",
            actionArgs: { title: "Tarefa sugerida", opportunityId: "opp-forjada-pelo-llm" },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ opportunityId: "opp-confiavel" }),
      );
    });

    it("sem relatedOpportunityId, usa actionArgs.opportunityId como fallback real", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: null,
          payload: {
            aiRunId: "run-1",
            actionType: "create_task",
            actionArgs: { title: "Tarefa sugerida", opportunityId: "opp-fallback" },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ opportunityId: "opp-fallback" }),
      );
    });
  });

  describe("actionType update_lead_field", () => {
    it("field/value real válidos: atualiza o lead", async () => {
      await listener.handle(
        makeEvent({
          relatedLeadId: "lead-1",
          payload: {
            aiRunId: "run-1",
            actionType: "update_lead_field",
            actionArgs: { field: "contact_name", value: "Maria Silva" },
          },
        }),
      );
      expect(services.leads.update).toHaveBeenCalledWith(
        { organizationId: "org-1" },
        "vendedor@teste.com",
        "lead-1",
        { contactName: "Maria Silva" },
      );
    });

    it("field diferente de contact_name: falha_execucao, nunca atualiza o lead", async () => {
      await listener.handle(
        makeEvent({
          relatedLeadId: "lead-1",
          payload: {
            aiRunId: "run-1",
            actionType: "update_lead_field",
            actionArgs: { field: "email", value: "x@x.com" },
          },
        }),
      );
      expect(services.leads.update).not.toHaveBeenCalled();
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        { organizationId: "org-1" },
        "run-1",
        expect.objectContaining({ status: "falha_execucao" }),
      );
    });

    it("sem relatedLeadId: falha_execucao, nunca atualiza", async () => {
      await listener.handle(
        makeEvent({
          relatedLeadId: null,
          payload: {
            aiRunId: "run-1",
            actionType: "update_lead_field",
            actionArgs: { field: "contact_name", value: "Maria" },
          },
        }),
      );
      expect(services.leads.update).not.toHaveBeenCalled();
    });
  });

  describe("actionType create_meeting_action_items", () => {
    it("cria uma tarefa real por item, origin 'reuniao'", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-9",
          payload: {
            aiRunId: "run-1",
            actionType: "create_meeting_action_items",
            actionArgs: { items: [{ title: "Enviar proposta" }, { title: "Agendar demo" }] },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledTimes(2);
      expect(services.tasks.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ origin: "reuniao", opportunityId: "opp-9" }),
      );
    });

    it("teto de 20 itens (achado BAIXO da Fase 10) — mais de 20 nunca cria mais que 20 tarefas", async () => {
      const items = Array.from({ length: 35 }, (_, i) => ({ title: `Item ${i}` }));
      await listener.handle(
        makeEvent({
          payload: {
            aiRunId: "run-1",
            actionType: "create_meeting_action_items",
            actionArgs: { items },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledTimes(20);
    });

    it("nenhum item com título válido: falha_execucao, nenhuma tarefa criada", async () => {
      await listener.handle(
        makeEvent({
          payload: {
            aiRunId: "run-1",
            actionType: "create_meeting_action_items",
            actionArgs: { items: [{ title: "" }, {}] },
          },
        }),
      );
      expect(services.tasks.create).not.toHaveBeenCalled();
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({ status: "falha_execucao" }),
      );
    });
  });

  describe("actionType mark_opportunity_at_risk — regressão de segurança (achado ALTO da Fase 2)", () => {
    it("relatedOpportunityId (dado confiável) tem precedência sobre actionArgs.opportunityId (controlado pelo LLM)", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-confiavel",
          payload: {
            aiRunId: "run-1",
            actionType: "mark_opportunity_at_risk",
            actionArgs: {
              reason: "concentração de pipeline",
              opportunityId: "opp-injetada-pelo-llm",
            },
          },
        }),
      );
      expect(services.opportunities.findById).toHaveBeenCalledWith(
        { organizationId: "org-1" },
        "vendedor@teste.com",
        "opp-confiavel",
      );
      expect(services.opportunities.findById).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "opp-injetada-pelo-llm",
      );
    });

    it("sem relatedOpportunityId, usa actionArgs.opportunityId como fallback real (Gestor Comercial)", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: null,
          payload: {
            aiRunId: "run-1",
            actionType: "mark_opportunity_at_risk",
            actionArgs: { reason: "concentração", opportunityId: "opp-explicita" },
          },
        }),
      );
      expect(services.opportunities.findById).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "opp-explicita",
      );
    });

    it("motivo já presente na lista de riscos: não duplica", async () => {
      services.opportunities.findById.mockResolvedValueOnce({
        id: "opp-1",
        risks: ["concentração de pipeline"],
      });
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "mark_opportunity_at_risk",
            actionArgs: { reason: "concentração de pipeline" },
          },
        }),
      );
      expect(services.opportunities.update).not.toHaveBeenCalled();
    });

    it("sem reason nem opportunityId: falha_execucao", async () => {
      await listener.handle(
        makeEvent({
          payload: { aiRunId: "run-1", actionType: "mark_opportunity_at_risk", actionArgs: {} },
        }),
      );
      expect(services.opportunities.findById).not.toHaveBeenCalled();
    });
  });

  describe("actionType draft_communication_reply — regressão de segurança (anti-spoofing de contato)", () => {
    it("persiste como NOTA interna, nunca envia de verdade (kind: 'note')", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: { body: "Obrigado pelo contato" },
          },
        }),
      );
      expect(services.communications.sendMessage).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "comm-1",
        expect.objectContaining({ kind: "note" }),
      );
    });

    it("contactUpdate.email bate com o remetente real: aplica o campo de contato", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: {
              body: "Obrigado",
              contactUpdate: {
                email: "contato@empresa.com",
                field: "phone",
                value: "+55 11 99999-0000",
              },
            },
          },
        }),
      );
      expect(services.people.applyApprovedContactField).toHaveBeenCalled();
    });

    it("contactUpdate.email NÃO bate com o remetente real (e-mail alucinado/injetado pelo modelo): ignora, nunca grava", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: {
              body: "Obrigado",
              contactUpdate: {
                email: "atacante@fora.com",
                field: "phone",
                value: "+55 11 90000-0000",
              },
            },
          },
        }),
      );
      expect(services.people.applyApprovedContactField).not.toHaveBeenCalled();
    });

    it("sem comunicação real encontrada para a empresa: falha_execucao, nunca chama sendMessage", async () => {
      services.communications.findLatestByCompany.mockResolvedValueOnce(undefined);
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: { body: "Obrigado" },
          },
        }),
      );
      expect(services.communications.sendMessage).not.toHaveBeenCalled();
    });
  });

  it("actionType desconhecido: falha_execucao com a mensagem real, nunca falha silenciosa", async () => {
    await listener.handle(
      makeEvent({ payload: { aiRunId: "run-1", actionType: "algo_inventado", actionArgs: {} } }),
    );
    expect(services.aiRuns.complete).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ status: "falha_execucao" }),
    );
  });

  it("erro lançado durante a execução: capturado, ai_run marcado falha_execucao com a mensagem real", async () => {
    services.tasks.create.mockRejectedValueOnce(new Error("banco fora do ar"));
    await listener.handle(
      makeEvent({
        payload: { aiRunId: "run-1", actionType: "create_task", actionArgs: {} },
      }),
    );
    expect(services.aiRuns.complete).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ status: "falha_execucao", errorMessage: "banco fora do ar" }),
    );
  });

  it("com relatedLeadId: sempre limpa aiSuggestionPending no final, mesmo em falha", async () => {
    services.tasks.create.mockRejectedValueOnce(new Error("qualquer erro"));
    await listener.handle(
      makeEvent({
        relatedLeadId: "lead-1",
        payload: { aiRunId: "run-1", actionType: "create_task", actionArgs: {} },
      }),
    );
    expect(services.leads.setAiSuggestionPending).toHaveBeenCalledWith(
      { organizationId: "org-1" },
      "lead-1",
      false,
    );
  });
});
