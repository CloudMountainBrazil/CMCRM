import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { AiActionsService } from "../../src/modules/ai-actions/ai-actions.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticTask,
  createSyntheticUser,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * doc 14 Fase 7 — `AiActionsService.undo`, o mecanismo real de "desfazer ação de IA"
 * (`ai_action_undo_log`, migration 0057). A fundação (gravar a entrada) já era testada
 * indiretamente por specs anteriores desta fase (dedup/tasks-bulk) — este spec cobre o
 * REVERSOR em si: cada `entity_table`/formato de `undo_payload`, idempotência
 * (`undone_at` já setado -> 409) e a recusa objetiva quando um humano alterou o registro
 * depois da IA (nunca um apagão silencioso).
 *
 * Entradas de `ai_action_undo_log` são inseridas DIRETO via `getMigratorDb()` (bypass do
 * listener real, que já tem cobertura própria) — só o suficiente para exercitar o reversor a
 * partir do estado gravado, mesmo padrão de `createSyntheticTask`/`createSyntheticPerson`.
 */
function buildAiActions(): AiActionsService {
  /*
   * F7 do doc 16: `OpportunitiesService` passou a AVISAR o PreSales quando a oportunidade muda
   * (D27) — inclusive quando quem move é o reversor de ação de IA, e isso está certo: desfazer
   * uma mudança de etapa é uma mudança de etapa. O que o reversor não pode é depender do outro
   * produto, então aqui entra um dublê que não faz nada.
   *
   * Sem ele o teste quebrava com "Cannot read properties of undefined" — e o motivo é o de
   * sempre: um construtor que ganha dependência quebra quem o constrói à mão.
   */
  const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;
  const opportunities = new OpportunitiesService(getAppDb(), null as never, presalesMudo);
  const leads = new LeadsService(getAppDb(), opportunities);
  // `resolveTaskScopeCondition` só usa `resolveViewer`/`resolveScopeCondition` (consulta
  // `users`/`permission_profiles`/`teams` direto) — não toca companies/opportunities/people/
  // aiRuns, então os 4 últimos parâmetros do construtor podem ficar `null` aqui, mesmo atalho
  // deliberado já usado em `tasks-bulk-action.spec.ts`.
  const tasks = new TasksService(
    getAppDb(),
    null as never,
    null as never,
    null as never,
    null as never,
  );
  return new AiActionsService(getAppDb(), opportunities, leads, tasks);
}

async function insertUndoLog(params: {
  orgId: string;
  actionType: string;
  entityTable: string;
  entityId: string;
  undoPayload: Record<string, unknown>;
  performedByUserId?: string | null;
}): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("ai_action_undo_log")
    .values({
      organization_id: params.orgId,
      ai_run_id: null,
      approval_id: null,
      action_type: params.actionType,
      entity_table: params.entityTable,
      entity_id: params.entityId,
      undo_payload: JSON.stringify(params.undoPayload),
      performed_by_user_id: params.performedByUserId ?? null,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

describe("AiActionsService.undo — reversor real de ai_action_undo_log (doc 14 Fase 7)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("create_task: tarefa intocada é apagada e a entrada fica marcada undone_at", async () => {
    const org = await createSyntheticOrg("fase07-undo-task-ok");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-task-ok.test", "org_admin");
    const taskId = await createSyntheticTask(org, { title: "Tarefa criada pela IA" });
    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_task",
      entityTable: "tasks",
      entityId: taskId,
      undoPayload: { taskId },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    const result = await aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id);
    expect(result.undoneAt).toBeTruthy();

    const taskAfter = await getMigratorDb()
      .selectFrom("tasks")
      .select(["id"])
      .where("id", "=", taskId)
      .executeTakeFirst();
    expect(taskAfter).toBeUndefined();

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("create_task: tarefa alterada por humano depois (status concluída) recusa com 409, nunca apaga", async () => {
    const org = await createSyntheticOrg("fase07-undo-task-touched");
    const admin = await createSyntheticUser(
      org,
      "admin@fase07-undo-task-touched.test",
      "org_admin",
    );
    const taskId = await createSyntheticTask(org, { title: "Tarefa criada pela IA" });
    // Simula um humano concluindo a tarefa DEPOIS da criação — bump real de updated_at via
    // trigger `set_updated_at()` (mesma UPDATE que `TasksService.complete` faria). Espera real
    // (não só um segundo statement) — sob suíte concorrente, INSERT+UPDATE em sequência
    // imediata podem colidir no mesmo tick de relógio do Postgres (achado real desta spec),
    // então garantimos folga de verdade acima da tolerância do serviço (1s).
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await getMigratorDb()
      .updateTable("tasks")
      .set({ status: "concluida", completed_at: new Date().toISOString() })
      .where("id", "=", taskId)
      .execute();
    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_task",
      entityTable: "tasks",
      entityId: taskId,
      undoPayload: { taskId },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id),
    ).rejects.toMatchObject({ status: 409 });

    const taskAfter = await getMigratorDb()
      .selectFrom("tasks")
      .select(["id", "status"])
      .where("id", "=", taskId)
      .executeTakeFirst();
    expect(taskAfter?.status).toBe("concluida"); // nunca apagada

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("idempotência: desfazer uma entrada já desfeita recusa com 409", async () => {
    const org = await createSyntheticOrg("fase07-undo-idempotent");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-idempotent.test", "org_admin");
    const taskId = await createSyntheticTask(org, { title: "Tarefa criada pela IA" });
    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_task",
      entityTable: "tasks",
      entityId: taskId,
      undoPayload: { taskId },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id);
    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id),
    ).rejects.toMatchObject({ status: 409 });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("contato criado (people): intocado é apagado; alterado por humano recusa", async () => {
    const org = await createSyntheticOrg("fase07-undo-people");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-people.test", "org_admin");

    const personOkId = await createSyntheticPerson(org, "Contato criado pela IA");
    const logOkId = await insertUndoLog({
      orgId: org.id,
      actionType: "sync_meeting_to_crm",
      entityTable: "people",
      entityId: personOkId,
      undoPayload: { personId: personOkId },
      performedByUserId: admin.id,
    });

    const personTouchedId = await createSyntheticPerson(org, "Outro contato criado pela IA");
    // Mesma folga real de tempo do teste de tarefa acima (evita colisão de tick de relógio
    // sob suíte concorrente).
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await getMigratorDb()
      .updateTable("people")
      .set({ name: "Nome corrigido por um humano" })
      .where("id", "=", personTouchedId)
      .execute();
    const logTouchedId = await insertUndoLog({
      orgId: org.id,
      actionType: "sync_meeting_to_crm",
      entityTable: "people",
      entityId: personTouchedId,
      undoPayload: { personId: personTouchedId },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await aiActions.undo(tenantOf(org, admin), admin.email, logOkId, admin.id);
    const personAfter = await getMigratorDb()
      .selectFrom("people")
      .select(["id"])
      .where("id", "=", personOkId)
      .executeTakeFirst();
    expect(personAfter).toBeUndefined();

    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logTouchedId, admin.id),
    ).rejects.toMatchObject({ status: 409 });
    const touchedAfter = await getMigratorDb()
      .selectFrom("people")
      .select(["id"])
      .where("id", "=", personTouchedId)
      .executeTakeFirst();
    expect(touchedAfter).toBeTruthy(); // nunca apagado

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("contactUpdate (merge de telefone/cargo) nunca é desfazível — recusa honesta, sem inventar valor anterior", async () => {
    const org = await createSyntheticOrg("fase07-undo-contact-merge");
    const admin = await createSyntheticUser(
      org,
      "admin@fase07-undo-contact-merge.test",
      "org_admin",
    );
    const personId = await createSyntheticPerson(org, "Contato existente");
    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "draft_communication_reply",
      entityTable: "people",
      entityId: personId,
      undoPayload: { personId, field: "phone" },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id),
    ).rejects.toMatchObject({ status: 409 });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("objeção: status 'aberta' é apagada; status 'resolvida' (humano já decidiu) recusa", async () => {
    const org = await createSyntheticOrg("fase07-undo-objection");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-objection.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste objeção");

    const openObjection = await getMigratorDb()
      .insertInto("account_objections")
      .values({
        organization_id: org.id,
        company_id: companyId,
        opportunity_id: null,
        source_type: "reuniao",
        text: "Preço acima do orçamento",
        status: "aberta",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const logOpenId = await insertUndoLog({
      orgId: org.id,
      actionType: "sync_meeting_to_crm",
      entityTable: "account_objections",
      entityId: openObjection.id,
      undoPayload: { objectionId: openObjection.id },
      performedByUserId: admin.id,
    });

    const resolvedObjection = await getMigratorDb()
      .insertInto("account_objections")
      .values({
        organization_id: org.id,
        company_id: companyId,
        opportunity_id: null,
        source_type: "reuniao",
        text: "Objeção já tratada",
        status: "resolvida",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const logResolvedId = await insertUndoLog({
      orgId: org.id,
      actionType: "sync_meeting_to_crm",
      entityTable: "account_objections",
      entityId: resolvedObjection.id,
      undoPayload: { objectionId: resolvedObjection.id },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await aiActions.undo(tenantOf(org, admin), admin.email, logOpenId, admin.id);
    const openAfter = await getMigratorDb()
      .selectFrom("account_objections")
      .select(["id"])
      .where("id", "=", openObjection.id)
      .executeTakeFirst();
    expect(openAfter).toBeUndefined();

    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logResolvedId, admin.id),
    ).rejects.toMatchObject({ status: 409 });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("mudança de etapa: reverte se ainda estiver em toStageId; recusa se um humano já moveu de novo", async () => {
    const org = await createSyntheticOrg("fase07-undo-stage");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-stage.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste etapa");
    const stageA = await createSyntheticPipelineStage(org);
    const stageB = await getMigratorDb()
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: stageA.pipelineId,
        key: "proposta",
        name: "Proposta",
        stage_order: 2,
        type: "aberta",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const stageC = await getMigratorDb()
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: stageA.pipelineId,
        key: "fechamento",
        name: "Fechamento",
        stage_order: 3,
        type: "aberta",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Caso 1: oportunidade ainda em stageB (para onde a IA moveu) — reverte para stageA.
    const oppOkId = await createSyntheticOpportunity(org, companyId, stageA, "Oportunidade A");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ stage_id: stageB.id })
      .where("id", "=", oppOkId)
      .execute();
    const logOkId = await insertUndoLog({
      orgId: org.id,
      actionType: "sync_meeting_to_crm",
      entityTable: "opportunities",
      entityId: oppOkId,
      undoPayload: { opportunityId: oppOkId, fromStageId: stageA.stageId, toStageId: stageB.id },
      performedByUserId: admin.id,
    });

    // Caso 2: um humano já moveu a oportunidade para stageC (não é mais stageB) — recusa.
    const oppTouchedId = await createSyntheticOpportunity(org, companyId, stageA, "Oportunidade B");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ stage_id: stageC.id })
      .where("id", "=", oppTouchedId)
      .execute();
    const logTouchedId = await insertUndoLog({
      orgId: org.id,
      actionType: "sync_meeting_to_crm",
      entityTable: "opportunities",
      entityId: oppTouchedId,
      undoPayload: {
        opportunityId: oppTouchedId,
        fromStageId: stageA.stageId,
        toStageId: stageB.id,
      },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await aiActions.undo(tenantOf(org, admin), admin.email, logOkId, admin.id);
    const oppOkAfter = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["stage_id as stageId"])
      .where("id", "=", oppOkId)
      .executeTakeFirstOrThrow();
    expect(oppOkAfter.stageId).toBe(stageA.stageId);

    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logTouchedId, admin.id),
    ).rejects.toMatchObject({ status: 409 });
    const oppTouchedAfter = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["stage_id as stageId"])
      .where("id", "=", oppTouchedId)
      .executeTakeFirstOrThrow();
    expect(oppTouchedAfter.stageId).toBe(stageC.id); // nunca pisou em cima da decisão humana

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("risco marcado: remove se ainda presente; recusa se já não consta mais", async () => {
    const org = await createSyntheticOrg("fase07-undo-risk");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-risk.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste risco");
    const stage = await createSyntheticPipelineStage(org);

    const oppId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade em risco");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ risks: ["Concorrente com preço menor"] })
      .where("id", "=", oppId)
      .execute();
    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "mark_opportunity_at_risk",
      entityTable: "opportunities",
      entityId: oppId,
      undoPayload: { opportunityId: oppId, addedRisk: "Concorrente com preço menor" },
      performedByUserId: admin.id,
    });

    const oppGoneId = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Oportunidade sem o risco mais",
    );
    const logGoneId = await insertUndoLog({
      orgId: org.id,
      actionType: "mark_opportunity_at_risk",
      entityTable: "opportunities",
      entityId: oppGoneId,
      undoPayload: { opportunityId: oppGoneId, addedRisk: "Risco que já não existe" },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id);
    const oppAfter = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["risks"])
      .where("id", "=", oppId)
      .executeTakeFirstOrThrow();
    expect(oppAfter.risks).not.toContain("Concorrente com preço menor");

    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logGoneId, admin.id),
    ).rejects.toMatchObject({ status: 409 });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("update_lead_field: reverte contact_name para o valor anterior real, inclusive quando esse valor era vazio", async () => {
    const org = await createSyntheticOrg("fase07-undo-lead");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-lead.test", "org_admin");

    const leadOkId = await getMigratorDb()
      .insertInto("leads")
      .values({ organization_id: org.id, contact_name: "Nome sugerido pela IA" })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const logOkId = await insertUndoLog({
      orgId: org.id,
      actionType: "update_lead_field",
      entityTable: "leads",
      entityId: leadOkId.id,
      undoPayload: { leadId: leadOkId.id, field: "contact_name", previousValue: "Nome original" },
      performedByUserId: admin.id,
    });

    const leadEmptyId = await getMigratorDb()
      .insertInto("leads")
      .values({ organization_id: org.id, contact_name: "Nome sugerido pela IA" })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const logEmptyId = await insertUndoLog({
      orgId: org.id,
      actionType: "update_lead_field",
      entityTable: "leads",
      entityId: leadEmptyId.id,
      undoPayload: { leadId: leadEmptyId.id, field: "contact_name", previousValue: null },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await aiActions.undo(tenantOf(org, admin), admin.email, logOkId, admin.id);
    const leadAfter = await getMigratorDb()
      .selectFrom("leads")
      .select(["contact_name as contactName"])
      .where("id", "=", leadOkId.id)
      .executeTakeFirstOrThrow();
    expect(leadAfter.contactName).toBe("Nome original");

    // Fase 1 do doc 20, entregável 3(b) — achado A09 do §5.0. Este caso RECUSAVA com 409 até
    // aquela fase, e a recusa era honesta: `UpdateLeadDto` não tinha semântica de limpar campo,
    // então não havia para onde voltar. O contrato passou a ter (`contactName: null`), e é o
    // caso de uso MAIS COMUM deste actionType — o agente preenche um contact_name vazio, e
    // 39 de 39 entradas reais medidas no banco de desenvolvimento tinham `previousValue` nulo.
    // Voltar ao vazio é a reversão correta, e não uma invenção de valor.
    await aiActions.undo(tenantOf(org, admin), admin.email, logEmptyId, admin.id);
    const leadEmptyAfter = await getMigratorDb()
      .selectFrom("leads")
      .select(["contact_name as contactName"])
      .where("id", "=", leadEmptyId.id)
      .executeTakeFirstOrThrow();
    expect(leadEmptyAfter.contactName).toBeNull();

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("GET (listUndoable): filtra por entityTable/entityId e nunca lista entradas já desfeitas", async () => {
    const org = await createSyntheticOrg("fase07-undo-list");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-list.test", "org_admin");
    const taskId = await createSyntheticTask(org, { title: "Tarefa A" });
    const otherTaskId = await createSyntheticTask(org, { title: "Tarefa B" });

    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_task",
      entityTable: "tasks",
      entityId: taskId,
      undoPayload: { taskId },
      performedByUserId: admin.id,
    });
    const otherLogId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_task",
      entityTable: "tasks",
      entityId: otherTaskId,
      undoPayload: { taskId: otherTaskId },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    const filtered = await aiActions.listUndoable(tenantOf(org, admin), admin.email, {
      entityTable: "tasks",
      entityId: taskId,
    });
    expect(filtered.map((r) => r.id)).toEqual([logId]);

    const general = await aiActions.listUndoable(tenantOf(org, admin), admin.email);
    expect(general.map((r) => r.id).sort()).toEqual([logId, otherLogId].sort());

    await aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id);
    const afterUndo = await aiActions.listUndoable(tenantOf(org, admin), admin.email);
    expect(afterUndo.map((r) => r.id)).toEqual([otherLogId]);

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("achado Alto (IDOR) da revisao de seguranca Fase 7: viewer fora do escopo nao consegue desfazer (=apagar) tarefa de outro responsavel via POST /ai-actions/:id/undo; escopo continua funcionando", async () => {
    const org = await createSyntheticOrg("fase07-undo-task-scope");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-task-scope.test", "org_admin");
    const ana = await createSyntheticUser(org, "ana@fase07-undo-task-scope.test", "member");
    const bruno = await createSyntheticUser(org, "bruno@fase07-undo-task-scope.test", "member");
    await assignProfileBySlug(org, bruno.id, "pre-vendas");

    // Cenario exato confirmado pela revisao: tarefa criada pelo agente 'reunioes' para Ana —
    // Bruno (pre-vendas) nao e responsavel nem criador, nenhum vinculo com a tarefa.
    const anaTaskId = await createSyntheticTask(org, {
      title: "Ligar para o cliente (agente reunioes)",
      assigneeUserId: ana.id,
      createdByUserId: admin.id,
    });
    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_meeting_action_items",
      entityTable: "tasks",
      entityId: anaTaskId,
      undoPayload: { taskId: anaTaskId },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    // Bruno chama POST /ai-actions/:id/undo sobre a entrada de undo da tarefa de Ana — recusado,
    // mesma mensagem generica de "ja nao existe" que a rota usa para id inexistente (nao e
    // oraculo de existencia).
    await expect(
      aiActions.undo(tenantOf(org, bruno), bruno.email, logId, bruno.id),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("já não existe") });

    const taskAfterAttack = await getMigratorDb()
      .selectFrom("tasks")
      .select(["id"])
      .where("id", "=", anaTaskId)
      .executeTakeFirst();
    expect(taskAfterAttack).toBeTruthy(); // NUNCA apagada por quem esta fora do escopo

    // Dentro do escopo (Ana e a responsavel real) o undo continua funcionando normalmente —
    // nao regrediu o caminho correto.
    await aiActions.undo(tenantOf(org, ana), ana.email, logId, ana.id);
    const taskAfterOwner = await getMigratorDb()
      .selectFrom("tasks")
      .select(["id"])
      .where("id", "=", anaTaskId)
      .executeTakeFirst();
    expect(taskAfterOwner).toBeUndefined();

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("achado Alto (IDOR): GET /ai-actions/undoable nao lista entrada de undo de tarefa fora do escopo do viewer", async () => {
    const org = await createSyntheticOrg("fase07-undo-list-scope");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-list-scope.test", "org_admin");
    const ana = await createSyntheticUser(org, "ana@fase07-undo-list-scope.test", "member");
    const bruno = await createSyntheticUser(org, "bruno@fase07-undo-list-scope.test", "member");
    await assignProfileBySlug(org, bruno.id, "pre-vendas");

    const anaTaskId = await createSyntheticTask(org, {
      title: "Tarefa da Ana",
      assigneeUserId: ana.id,
    });
    const brunoTaskId = await createSyntheticTask(org, {
      title: "Tarefa do Bruno",
      assigneeUserId: bruno.id,
    });
    const anaLogId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_meeting_action_items",
      entityTable: "tasks",
      entityId: anaTaskId,
      undoPayload: { taskId: anaTaskId },
      performedByUserId: admin.id,
    });
    const brunoLogId = await insertUndoLog({
      orgId: org.id,
      actionType: "create_task",
      entityTable: "tasks",
      entityId: brunoTaskId,
      undoPayload: { taskId: brunoTaskId },
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    const brunoView = await aiActions.listUndoable(tenantOf(org, bruno), bruno.email);
    expect(brunoView.map((r) => r.id)).toEqual([brunoLogId]); // so a propria, nunca a da Ana

    // org_admin nao tem recorte (resolveScopeCondition retorna null) — ve as duas, comportamento
    // anterior preservado.
    const adminView = await aiActions.listUndoable(tenantOf(org, admin), admin.email);
    expect(adminView.map((r) => r.id).sort()).toEqual([anaLogId, brunoLogId].sort());

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });

  it("action_type/undo_payload sem entity_table reconhecida recusa com 409, nunca 500 silencioso", async () => {
    const org = await createSyntheticOrg("fase07-undo-unknown");
    const admin = await createSyntheticUser(org, "admin@fase07-undo-unknown.test", "org_admin");
    const logId = await insertUndoLog({
      orgId: org.id,
      actionType: "algo_novo",
      entityTable: "communications",
      entityId: randomUUID(),
      undoPayload: {},
      performedByUserId: admin.id,
    });

    const aiActions = buildAiActions();
    await expect(
      aiActions.undo(tenantOf(org, admin), admin.email, logId, admin.id),
    ).rejects.toMatchObject({ status: 409 });

    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });
});
