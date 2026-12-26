import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiApprovalDecisionListener } from "../../src/modules/ai-agents/ai-approval-decision.listener.js";
import { AiActionExecutorService } from "../../src/modules/ai-action-execution/ai-action-executor.service.js";

/**
 * Testes de PROTEÇÃO (não de refatoração) — R12/CMCRM-P1-014: este arquivo tem 68/15 de
 * complexidade cognitiva, decisão automática de aprovação por IA (risco de negócio real),
 * e a regra explícita da Fase 2 é "sem teste, não mexe". Cobre os `actionType` reais do
 * catálogo + os achados de segurança já corrigidos nele (precedência de
 * `relatedOpportunityId` sobre `actionArgs.opportunityId`, verificação de e-mail do
 * remetente real antes de aplicar `contactUpdate`) como REGRESSÃO — se uma refatoração
 * futura reintroduzir qualquer um dos bugs originais, estes testes devem quebrar.
 *
 * Fase 7 do doc 14 acrescenta: `sync_meeting_to_crm` (actionType composto novo), as três
 * extrações novas de `draft_communication_reply` (newContact/task/objection), e a gravação de
 * `ai_action_undo_log` (`aiRuns.recordUndoLog`) — verificada como "foi chamada", nunca o
 * conteúdo exato do SQL (isso é responsabilidade do teste de integração do serviço).
 *
 * Fase 1 do doc 20: o efeito real saiu do listener para `AiActionExecutorService`, porque a
 * mesma ação passou a ter dois caminhos (aprovação e automático) e o produto tem UM executor
 * por ação. Este arquivo é a prova de que a extração foi comportamental-preservada — nenhum
 * assert foi alterado. O que mudou é a fábrica abaixo (o listener recebe o executor em vez dos
 * seis serviços de efeito) e o retorno de `applyApprovedContactField`, que passou a carregar o
 * estado anterior real para o desfazer poder voltar atrás.
 */
function makeEvent(overrides: Record<string, unknown> = {}) {
  return {
    tenantContext: { organizationId: "org-1", actorUserId: "user-approver" },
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
    aiRuns: {
      complete: vi.fn().mockResolvedValue(undefined),
      recordUndoLog: vi.fn().mockResolvedValue(undefined),
    },
    tasks: { create: vi.fn().mockResolvedValue({ id: "task-1" }) },
    leads: {
      findById: vi.fn().mockResolvedValue({ id: "lead-1", contactName: "Nome antigo" }),
      update: vi.fn().mockResolvedValue({ id: "lead-1" }),
      setAiSuggestionPending: vi.fn().mockResolvedValue(undefined),
      create: vi.fn().mockResolvedValue({ id: "lead-novo-1" }),
    },
    opportunities: {
      findById: vi.fn().mockResolvedValue({
        id: "opp-1",
        risks: [],
        companyId: "company-1",
        stageId: "stage-old",
      }),
      update: vi.fn().mockResolvedValue({ id: "opp-1" }),
      moveStage: vi.fn().mockResolvedValue({ id: "opp-1" }),
    },
    communications: {
      findLatestByCompany: vi.fn().mockResolvedValue({
        id: "comm-1",
        contactEmail: "contato@empresa.com",
        contactPhone: null,
        channel: "email",
      }),
      findForAiExecution: vi.fn().mockResolvedValue(null),
      findByIdForAiExecution: vi.fn().mockResolvedValue(null),
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
    people: {
      applyApprovedContactField: vi.fn().mockResolvedValue({
        person: { id: "person-1" },
        created: false,
        previousPhones: ["+55 11 90000-0000"],
        previousTitle: null,
      }),
      restoreContactField: vi.fn().mockResolvedValue(undefined),
      create: vi.fn().mockResolvedValue({ id: "person-2" }),
    },
    accountObjections: {
      create: vi.fn().mockResolvedValue({ id: "objection-1" }),
    },
  };
}

function makeListener(services: ReturnType<typeof makeServices>) {
  // `db` só é usado pelos caminhos de reversão de emergência do contrato de ação automática,
  // que este arquivo não exercita — o caminho de APROVAÇÃO nunca os chama.
  const executor = new AiActionExecutorService(
    undefined as never,
    services.aiRuns as never,
    services.tasks as never,
    services.leads as never,
    services.opportunities as never,
    services.communications as never,
    services.people as never,
    services.accountObjections as never,
  );
  return new AiApprovalDecisionListener(
    services.aiRuns as never,
    services.leads as never,
    executor,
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
    expect(services.aiRuns.complete).toHaveBeenCalledWith(
      { organizationId: "org-1", actorUserId: "user-approver" },
      "run-1",
      { status: "rejeitado" },
    );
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
        { organizationId: "org-1", actorUserId: "user-approver" },
        "vendedor@teste.com",
        expect.objectContaining({ title: "Ligar pro cliente", origin: "ia" }),
        expect.objectContaining({ aiRunId: "run-1", approvalId: "approval-1" }),
      );
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        { organizationId: "org-1", actorUserId: "user-approver" },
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
        expect.anything(),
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
        expect.anything(),
      );
    });
  });

  describe("actionType update_lead_field", () => {
    it("field/value real válidos: atualiza o lead e grava undo com o valor anterior real", async () => {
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
        { organizationId: "org-1", actorUserId: "user-approver" },
        "vendedor@teste.com",
        "lead-1",
        { contactName: "Maria Silva" },
      );
      expect(services.aiRuns.recordUndoLog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          entityTable: "leads",
          undoPayload: { leadId: "lead-1", field: "contact_name", previousValue: "Nome antigo" },
        }),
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
        { organizationId: "org-1", actorUserId: "user-approver" },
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
        expect.anything(),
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
        { organizationId: "org-1", actorUserId: "user-approver" },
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

    it("motivo já presente na lista de riscos: não duplica nem grava undo (nada mudou de fato)", async () => {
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
      expect(services.aiRuns.recordUndoLog).not.toHaveBeenCalled();
    });

    it("risco novo: grava undo com o risco adicionado", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "mark_opportunity_at_risk",
            actionArgs: { reason: "cliente sumiu" },
          },
        }),
      );
      expect(services.aiRuns.recordUndoLog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          entityTable: "opportunities",
          undoPayload: { opportunityId: "opp-1", addedRisk: "cliente sumiu" },
        }),
      );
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

    it("contactUpdate.email bate com o remetente real: aplica o campo de contato e grava undo", async () => {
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
      expect(services.aiRuns.recordUndoLog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          entityTable: "people",
          // Fase 1 do doc 20, entregável 3(a): o undo_payload passou a carregar o estado
          // ANTERIOR real. Para `phone` é o array INTEIRO, porque o merge não é substituição —
          // guardar \"o telefone anterior\" não descreveria o estado de quem tinha três. Sem
          // isto, `AiActionsService` recusava reverter, e o veredito no catálogo era
          // `nao_reverte`.
          undoPayload: {
            personId: "person-1",
            field: "phone",
            appliedValue: expect.any(String),
            previousPhones: ["+55 11 90000-0000"],
          },
        }),
      );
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

    // --- Fase 7 do doc 14 — três extrações novas ---------------------------------------------
    it("newContact real: cria a pessoa vinculada à empresa relacionada e grava undo", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: {
              body: "Obrigado",
              newContact: { name: "João Decisor", role: "decisor-economico" },
            },
          },
        }),
      );
      expect(services.people.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          name: "João Decisor",
          companyId: "company-1",
          decisionRole: "decisor-economico",
        }),
      );
      expect(services.aiRuns.recordUndoLog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ entityTable: "people", undoPayload: { personId: "person-2" } }),
      );
    });

    it("newContact com role livre (não bate com PERSON_DECISION_ROLES real): decisionRole nunca é gravado inventado", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: {
              body: "Obrigado",
              newContact: { name: "Ana", role: "chefe supremo" },
            },
          },
        }),
      );
      expect(services.people.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ decisionRole: undefined }),
      );
    });

    it("task real: cria tarefa origin 'ia' vinculada à oportunidade/empresa relacionadas", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: {
              body: "Obrigado",
              task: { title: "Enviar proposta até sexta", dueInDays: 3 },
            },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({
          title: "Enviar proposta até sexta",
          companyId: "company-1",
          opportunityId: "opp-1",
          origin: "ia",
        }),
        expect.anything(),
      );
    });

    it("objection real: grava em account_objections com source_type 'email' e undo", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: "company-1",
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "draft_communication_reply",
            actionArgs: { body: "Obrigado", objection: { text: "Preço acima do orçamento" } },
          },
        }),
      );
      expect(services.accountObjections.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          companyId: "company-1",
          opportunityId: "opp-1",
          sourceType: "email",
          text: "Preço acima do orçamento",
        }),
      );
      expect(services.aiRuns.recordUndoLog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ entityTable: "account_objections" }),
      );
    });
  });

  /**
   * Fase 14 Tema 3 (correção do descarte silencioso, 23/09/2026, ordem do dono) — caso real
   * que motivou a correção: "enviei um email teste com uma oportunidade para o CMCRM demo e
   * nada aconteceu", porque o pipeline descartava a leitura inteira de e-mail de domínio de
   * webmail público (gmail.com) junto com o bloqueio, correto, de resolução automática de
   * empresa. `create_lead` é a ação nova que separa as duas perguntas: "de qual empresa é
   * este e-mail" (continua bloqueado para webmail — nunca testado aqui, é
   * `resolveOrCreateCompanyByDomain`/imap-sync que garante isso, provado em
   * `imap-sync-real.spec.ts`) e "este e-mail contém uma oportunidade" (a IA responde sem
   * precisar da primeira).
   */
  describe("actionType create_lead (Fase 14 Tema 3) — e-mail sem empresa conhecida, sinal real de oportunidade", () => {
    it("caso real do dono: thread nova de gmail.com com pedido de proposta — cria lead real SEM empresa vinculada", async () => {
      services.communications.findByIdForAiExecution = vi.fn().mockResolvedValue({
        id: "comm-gmail-1",
        contactEmail: "consultor.demo@gmail.com",
        contactPhone: null,
        channel: "email",
      });

      await listener.handle(
        makeEvent({
          // Nenhuma empresa real como alvo desta aprovação — é exatamente o caso que antes
          // fazia a execução nem chegar a existir.
          relatedCompanyId: null,
          payload: {
            aiRunId: "run-1",
            actionType: "create_lead",
            communicationId: "comm-gmail-1",
            actionArgs: {
              leadContactName: "Consultor Demo",
              leadChannelHandle: "consultor.demo@gmail.com",
              leadMessage: "Pede proposta comercial para o projeto Detran DF.",
            },
          },
        }),
      );

      expect(services.leads.create).toHaveBeenCalledTimes(1);
      const dto = services.leads.create.mock.calls[0][1];
      expect(dto).toEqual({
        origin: "email",
        channelHandle: "consultor.demo@gmail.com",
        contactName: "Consultor Demo",
        message: "Pede proposta comercial para o projeto Detran DF.",
      });
      // A prova central do critério de aceite: o DTO enviado a LeadsService.create não carrega
      // companyId nenhum — não existe campo para isso no DTO, e nenhuma empresa foi lida/criada
      // para preenchê-lo. O lead nasce sem empresa; quem vincula é o humano, pela tela.
      expect(dto).not.toHaveProperty("companyId");

      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({
          status: "executado",
          output: expect.objectContaining({ createdLeadId: "lead-novo-1" }),
        }),
      );
      // Fase 14 Tema 3 — de propósito, sem entrada de desfazer (ver ACTION_TYPE_AUDIT,
      // undoVerdict 'nao_reverte'): gravar aqui produziria um botão "desfazer" que a tela
      // mostraria e que sempre recusaria, porque o ramo 'leads' de AiActionsService.undo só
      // sabe reverter update_lead_field.
      expect(services.aiRuns.recordUndoLog).not.toHaveBeenCalled();
    });

    it("leadChannelHandle NÃO bate com o remetente real da comunicação (alucinado/injetado pelo modelo): nunca cria lead", async () => {
      services.communications.findByIdForAiExecution = vi.fn().mockResolvedValue({
        id: "comm-gmail-1",
        contactEmail: "consultor.demo@gmail.com",
        contactPhone: null,
        channel: "email",
      });

      await listener.handle(
        makeEvent({
          relatedCompanyId: null,
          payload: {
            aiRunId: "run-1",
            actionType: "create_lead",
            communicationId: "comm-gmail-1",
            actionArgs: {
              leadChannelHandle: "outra-pessoa@gmail.com",
              leadMessage: "Pede proposta comercial.",
            },
          },
        }),
      );

      expect(services.leads.create).not.toHaveBeenCalled();
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({ status: "falha_execucao" }),
      );
    });

    it("sem communicationId na aprovação: falha_execucao, nunca cria lead", async () => {
      await listener.handle(
        makeEvent({
          relatedCompanyId: null,
          payload: {
            aiRunId: "run-1",
            actionType: "create_lead",
            actionArgs: {
              leadChannelHandle: "consultor.demo@gmail.com",
              leadMessage: "Pede proposta comercial.",
            },
          },
        }),
      );

      expect(services.leads.create).not.toHaveBeenCalled();
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({ status: "falha_execucao" }),
      );
    });
  });

  describe("actionType sync_meeting_to_crm (Fase 7 do doc 14) — pacote composto do agente Reuniões", () => {
    it("sem relatedOpportunityId: falha_execucao", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: null,
          payload: {
            aiRunId: "run-1",
            actionType: "sync_meeting_to_crm",
            actionArgs: { items: [{ title: "x" }] },
          },
        }),
      );
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({ status: "falha_execucao" }),
      );
      expect(services.opportunities.findById).not.toHaveBeenCalled();
    });

    it("items reais: cria uma tarefa real por item, origin 'reuniao'", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "sync_meeting_to_crm",
            actionArgs: { items: [{ title: "Enviar contrato" }, { title: "Agendar follow-up" }] },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledTimes(2);
      expect(services.tasks.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({
          origin: "reuniao",
          opportunityId: "opp-1",
          companyId: "company-1",
        }),
        expect.objectContaining({ actionType: "sync_meeting_to_crm" }),
      );
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({ status: "executado" }),
      );
    });

    it("newContacts reais: cria uma pessoa real por contato", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "sync_meeting_to_crm",
            actionArgs: { newContacts: [{ name: "Carla" }, { name: "" }] },
          },
        }),
      );
      // segundo contato sem nome real é descartado, nunca cria pessoa vazia
      expect(services.people.create).toHaveBeenCalledTimes(1);
      expect(services.people.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ name: "Carla", companyId: "company-1" }),
      );
    });

    it("newContacts sem empresa vinculada à oportunidade: falha registrada, nenhuma pessoa criada", async () => {
      services.opportunities.findById.mockResolvedValueOnce({
        id: "opp-1",
        risks: [],
        companyId: null,
        stageId: "stage-old",
      });
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "sync_meeting_to_crm",
            actionArgs: { newContacts: [{ name: "Carla" }] },
          },
        }),
      );
      expect(services.people.create).not.toHaveBeenCalled();
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({ status: "falha_execucao" }),
      );
    });

    it("objections reais: grava uma objeção real por entrada, source_type 'reuniao'", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "sync_meeting_to_crm",
            actionArgs: { objections: [{ text: "Prazo apertado" }] },
          },
        }),
      );
      expect(services.accountObjections.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          companyId: "company-1",
          opportunityId: "opp-1",
          sourceType: "reuniao",
          text: "Prazo apertado",
        }),
      );
    });

    it("stageChangeSuggestion real: chama moveStage com o stageId real e grava undo com fromStageId/toStageId", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "sync_meeting_to_crm",
            actionArgs: {
              stageChangeSuggestion: {
                toStageId: "stage-new",
                toStageName: "Negociação",
                reason: "cliente confirmou avanço na reunião",
              },
            },
          },
        }),
      );
      expect(services.opportunities.moveStage).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "opp-1",
        { stageId: "stage-new" },
      );
      expect(services.aiRuns.recordUndoLog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          entityTable: "opportunities",
          undoPayload: { opportunityId: "opp-1", fromStageId: "stage-old", toStageId: "stage-new" },
        }),
      );
    });

    it("moveStage falha (ex. etapa exige nextAction ausente): falha PARCIAL, não derruba as outras sub-ações do mesmo pacote", async () => {
      services.opportunities.moveStage.mockRejectedValueOnce(
        new Error("campos obrigatórios ausentes para mover para esta etapa: nextAction"),
      );
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: {
            aiRunId: "run-1",
            actionType: "sync_meeting_to_crm",
            actionArgs: {
              items: [{ title: "Enviar contrato" }],
              stageChangeSuggestion: {
                toStageId: "stage-new",
                toStageName: "Negociação",
                reason: "cliente confirmou avanço",
              },
            },
          },
        }),
      );
      expect(services.tasks.create).toHaveBeenCalledTimes(1);
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({
          status: "executado",
          output: expect.objectContaining({
            createdTaskIds: ["task-1"],
            failures: expect.arrayContaining([expect.stringContaining("stageChangeSuggestion")]),
          }),
        }),
      );
    });

    it("nenhum campo real presente: falha_execucao (agente deveria ter chamado no_action)", async () => {
      await listener.handle(
        makeEvent({
          relatedOpportunityId: "opp-1",
          payload: { aiRunId: "run-1", actionType: "sync_meeting_to_crm", actionArgs: {} },
        }),
      );
      expect(services.aiRuns.complete).toHaveBeenCalledWith(
        expect.anything(),
        "run-1",
        expect.objectContaining({ status: "falha_execucao" }),
      );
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
      { organizationId: "org-1", actorUserId: "user-approver" },
      "lead-1",
      false,
    );
  });
});
