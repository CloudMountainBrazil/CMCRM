import "dotenv/config";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createDb, createPool, withTenant, type Db } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Fase 1 do doc 20 ("Registro automático do que aconteceu") — validação real dos entregáveis,
 * contra a API e o banco de verdade.
 *
 * O que **não** é mockado: o canal worker→API (mesmo endpoint, mesmo guard, mesmo segredo que o
 * worker usa), os executores, o contrato de ação automática, as entradas de desfazer e o
 * desfazer em si. O que é **semeado**, pelo mesmo motivo declarado no e2e da Fase 0: o
 * histórico de decisões humanas que autoriza a promoção — gerá-lo por 30 execuções reais de
 * agente custaria meia hora de chamadas pagas para provar a mesma coisa.
 *
 * O que estes testes **não** cobrem, e está registrado no §5.1: o disparo a partir de uma
 * proposta real de um agente real. O caminho do worker até a API é exercitado pelo módulo real
 * do worker num script à parte (`fase1-run/prova-canal-worker.mjs`), mas fazer um agente
 * PROPOR de verdade exige chamada paga de LLM por rodada, e o que ela acrescentaria é a única
 * parte que já é exercitada por `ai-agents.spec.ts` na suíte.
 */
const API = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const WORKER_SECRET = process.env.CMCRM_WORKER_API_SECRET ?? "";

async function inTenant<T>(organizationId: string, fn: (trx: Db) => Promise<T>): Promise<T> {
  const kysely = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  try {
    return await withTenant(kysely, { organizationId }, fn as never);
  } finally {
    await kysely.destroy();
  }
}

async function bootstrapOrg(request: APIRequestContext, slug: string, cnpj: string) {
  const stamp = Date.now();
  const adminEmail = `admin@autonomia1-${slug}-${stamp}.test`;
  const orgDisplayName = `Autonomia1 ${slug} ${stamp}`;
  const response = await request.post(`${API}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${slug}`, email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj,
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: `Equipe ${slug} E2E` }],
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as { organizationId: string };
  return { adminEmail, organizationId: body.organizationId, stamp };
}

async function login(page: Page, email: string) {
  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(email);
  await page.locator("#password").fill(E2E_TEST_PASSWORD);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

async function accessToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(token).toBeTruthy();
  return token as string;
}

async function userId(organizationId: string, email: string): Promise<string> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", email)
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

async function inviteSecondDecider(
  request: APIRequestContext,
  headers: Record<string, string>,
  organizationId: string,
  stamp: number,
): Promise<string> {
  const email = `segundo.decisor.${stamp}@autonomia1.test`;
  const response = await request.post(`${API}/users/invite`, {
    headers,
    data: { name: `Segundo Decisor ${stamp}`, email, permissionProfileSlug: "gestor-comercial" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return userId(organizationId, email);
}

/** Mesma semeadura do e2e da Fase 0 — histórico de decisões humanas, na tabela real. */
async function seedDecisions(
  organizationId: string,
  params: { actionType: string; approved: number; deciderIds: string[] },
) {
  await inTenant(organizationId, async (trx) => {
    const approval = await trx
      .insertInto("approvals")
      .values({
        organization_id: organizationId,
        category: "ia",
        subject: `Semente de medição — ${params.actionType}`,
        requested_by_user_id: null,
        status: "pendente",
        evidence: null,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const rows = Array.from({ length: params.approved }, (_unused, index) => ({
      organization_id: organizationId,
      approval_id: approval.id,
      proposal_item_id: null,
      label: `${params.actionType} semeado aprovado ${index}`,
      status: "aprovado",
      decided_by_user_id: params.deciderIds[index % params.deciderIds.length],
      decided_at: new Date().toISOString(),
      payload: JSON.stringify({
        agentKey: "reunioes",
        aiRunId: null,
        actionType: params.actionType,
        actionArgs: {},
      }),
    }));
    await trx
      .insertInto("approval_items")
      .values(rows as never)
      .execute();
  });
}

async function promote(
  request: APIRequestContext,
  headers: Record<string, string>,
  actionType: string,
) {
  const response = await request.post(`${API}/ai/autonomy/promotions/${actionType}`, {
    headers,
    data: { state: "aprovada", note: `promovido pelo e2e da Fase 1 (${actionType})` },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

/** Uma execução real de IA, como o worker a cria antes de chamar a API. */
async function createAiRun(
  organizationId: string,
  params: { agentKey: string; targetType: string | null; targetId: string | null },
): Promise<string> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .insertInto("ai_runs")
      .values({
        organization_id: organizationId,
        agent_key: params.agentKey,
        trigger_type: "reuniao-processada",
        mode: "real",
        target_type: params.targetType,
        target_id: params.targetId,
        input_snapshot: JSON.stringify(params),
        status: "em_execucao",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

async function pendingApprovalItems(organizationId: string): Promise<number> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("approval_items")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .where("status", "=", "pendente")
      .executeTakeFirstOrThrow();
    return Number(row.total);
  });
}

async function undoEntries(organizationId: string, aiRunId: string) {
  return inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("ai_action_undo_log")
      .select([
        "id",
        "action_type as actionType",
        "entity_table as entityTable",
        "entity_id as entityId",
        "approval_id as approvalId",
        "performed_by_user_id as performedByUserId",
        "undo_payload as undoPayload",
      ])
      .where("ai_run_id", "=", aiRunId)
      .execute(),
  );
}

function workerHeaders() {
  return { "x-cmcrm-worker-secret": WORKER_SECRET, "content-type": "application/json" };
}

// =============================================================================================
// Entregável 1 — o gatilho que a Fase 0 deliberadamente não abriu
// =============================================================================================

test("o canal worker→API: sem segredo não passa, sem promoção devolve 'aprovacao', e nenhuma das duas coisas executa nada", async ({
  request,
}) => {
  test.setTimeout(120_000);
  expect(
    WORKER_SECRET,
    "CMCRM_WORKER_API_SECRET precisa estar no ambiente do e2e — é o mesmo segredo que o worker usa",
  ).not.toBe("");
  const { organizationId } = await bootstrapOrg(request, "canal", "21.111.222/0001-10");
  const aiRunId = await createAiRun(organizationId, {
    agentKey: "reunioes",
    targetType: null,
    targetId: null,
  });

  // Sem segredo nenhum: o endpoint interno não é uma porta aberta.
  const semSegredo = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    data: {
      organizationId,
      actionType: "create_meeting_action_items",
      agentKey: "reunioes",
      actionArgs: { items: [{ title: "não deveria existir" }] },
      aiRunId,
    },
  });
  expect(semSegredo.status()).toBe(401);

  // Com um segredo errado: idem, e a comparação é em tempo constante.
  const segredoErrado = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: { "x-cmcrm-worker-secret": "x".repeat(WORKER_SECRET.length) },
    data: {
      organizationId,
      actionType: "create_meeting_action_items",
      agentKey: "reunioes",
      actionArgs: { items: [{ title: "não deveria existir" }] },
      aiRunId,
    },
  });
  expect(segredoErrado.status()).toBe(401);

  // Com o segredo certo, mas sem o dono ter promovido nada: a resposta é `aprovacao`, e não um
  // erro — é o caso comum, e o worker segue criando a aprovação como sempre fez.
  const semPromocao = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders(),
    data: {
      organizationId,
      actionType: "create_meeting_action_items",
      agentKey: "reunioes",
      actionArgs: { items: [{ title: "não deveria existir" }] },
      aiRunId,
    },
  });
  expect(semPromocao.ok(), await semPromocao.text()).toBeTruthy();
  expect((await semPromocao.json()).mode).toBe("aprovacao");

  // Nenhuma das três tentativas produziu efeito real.
  const tarefas = await inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("tasks")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow();
    return Number(row.total);
  });
  expect(tarefas).toBe(0);
});

// =============================================================================================
// Entregável 2 — os dois executores automáticos que faltavam
// =============================================================================================

test("lote automático (create_meeting_action_items): cada item vira uma tarefa real com a PRÓPRIA entrada de desfazer, e nenhuma aprovação é criada", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "lote",
    "21.222.333/0001-20",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const first = await userId(organizationId, adminEmail);
  const second = await inviteSecondDecider(request, headers, organizationId, stamp);
  await seedDecisions(organizationId, {
    actionType: "create_meeting_action_items",
    approved: 30,
    deciderIds: [first, second],
  });
  await promote(request, headers, "create_meeting_action_items");

  const pendingBefore = await pendingApprovalItems(organizationId);
  const aiRunId = await createAiRun(organizationId, {
    agentKey: "reunioes",
    targetType: null,
    targetId: null,
  });

  const titles = [`Item A ${stamp}`, `Item B ${stamp}`, `Item C ${stamp}`];
  const response = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders(),
    data: {
      organizationId,
      actionType: "create_meeting_action_items",
      agentKey: "reunioes",
      actionArgs: { items: titles.map((title) => ({ title })) },
      aiRunId,
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as {
    mode: string;
    result: { effects: Array<{ entityTable: string; entityId: string; undoLogId: string }> };
  };
  expect(body.mode).toBe("automatico");

  // Três itens, três tarefas reais, três entradas de desfazer — o lote não "desfaz junto",
  // cada tarefa é revertida sozinha.
  expect(body.result.effects).toHaveLength(3);
  const entries = await undoEntries(organizationId, aiRunId);
  expect(entries).toHaveLength(3);
  for (const entry of entries) {
    expect(entry.entityTable).toBe("tasks");
    // Ninguém aprovou, e a trilha diz isso nos dois campos que existem para dizê-lo.
    expect(entry.approvalId).toBeNull();
    expect(entry.performedByUserId).toBeNull();
  }

  const createdTitles = await inTenant(organizationId, async (trx) => {
    const rows = await trx.selectFrom("tasks").select(["title", "origin"]).execute();
    return rows;
  });
  expect(createdTitles).toHaveLength(3);
  expect(createdTitles.map((row) => row.title).sort()).toEqual([...titles].sort());
  for (const row of createdTitles) expect(row.origin).toBe("reuniao");

  // E o ponto inteiro do entregável: isto NÃO virou fila para ninguém.
  expect(await pendingApprovalItems(organizationId)).toBe(pendingBefore);
});

test("composto automático (sync_meeting_to_crm): sub-ações com desfazer próprio, revertidas isoladamente — não existe 'desfazer o pacote'", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "composto",
    "21.333.444/0001-30",
  );
  await login(page, adminEmail);
  const token = await accessToken(page);
  const headers = { Authorization: `Bearer ${token}` };
  const first = await userId(organizationId, adminEmail);
  const second = await inviteSecondDecider(request, headers, organizationId, stamp);
  await seedDecisions(organizationId, {
    actionType: "sync_meeting_to_crm",
    approved: 30,
    deciderIds: [first, second],
  });
  await promote(request, headers, "sync_meeting_to_crm");

  const { opportunityId } = await seedOpportunity(organizationId, first, stamp);
  const aiRunId = await createAiRun(organizationId, {
    agentKey: "reunioes",
    targetType: "opportunity",
    targetId: opportunityId,
  });

  const response = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders(),
    data: {
      organizationId,
      actionType: "sync_meeting_to_crm",
      agentKey: "reunioes",
      targetType: "opportunity",
      targetId: opportunityId,
      aiRunId,
      actionArgs: {
        items: [{ title: `Ação da reunião ${stamp}` }],
        newContacts: [{ name: `Contato da reunião ${stamp}`, email: `contato.${stamp}@alvo.test` }],
        objections: [{ text: `Objeção real levantada na reunião ${stamp}` }],
      },
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as {
    mode: string;
    result: { effects: Array<{ entityTable: string; entityId: string; undoLogId: string }> };
  };
  expect(body.mode).toBe("automatico");

  // Três sub-ações, três tabelas diferentes, três entradas de desfazer independentes.
  const tables = body.result.effects.map((effect) => effect.entityTable).sort();
  expect(tables).toEqual(["account_objections", "people", "tasks"]);
  const entries = await undoEntries(organizationId, aiRunId);
  expect(entries).toHaveLength(3);
  for (const entry of entries) {
    expect(entry.approvalId).toBeNull();
    expect(entry.performedByUserId).toBeNull();
  }

  // Desfazer UMA sub-ação (a objeção) não toca nas outras duas — é isso que "cada sub-ação é
  // revertida isoladamente" significa, e é por isso que inventar um "desfazer o pacote" seria
  // mentira de interface.
  const objection = entries.find((entry) => entry.entityTable === "account_objections");
  expect(objection).toBeDefined();
  const undone = await request.post(`${API}/ai-actions/${objection!.id}/undo`, { headers });
  expect(undone.ok(), await undone.text()).toBeTruthy();

  const sobrou = await inTenant(organizationId, async (trx) => {
    const objections = await trx
      .selectFrom("account_objections")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow();
    const tasks = await trx
      .selectFrom("tasks")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow();
    const people = await trx
      .selectFrom("people")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .executeTakeFirstOrThrow();
    return {
      objections: Number(objections.total),
      tasks: Number(tasks.total),
      people: Number(people.total),
    };
  });
  expect(sobrou.objections).toBe(0);
  expect(sobrou.tasks).toBe(1);
  expect(sobrou.people).toBe(1);
});

/** Pipeline/estágio/empresa/oportunidade reais, o mínimo para `sync_meeting_to_crm` ter alvo. */
async function seedOpportunity(organizationId: string, ownerUserId: string, stamp: number) {
  return inTenant(organizationId, async (trx) => {
    const company = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        name: `Empresa alvo ${stamp}`,
        domain: `alvo${stamp}.test`,
        owner_user_id: ownerUserId,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const pipeline = await trx
      .selectFrom("pipelines")
      .select(["id"])
      .orderBy("created_at", "asc")
      .limit(1)
      .executeTakeFirstOrThrow();
    const stage = await trx
      .selectFrom("stages")
      .select(["id"])
      .where("pipeline_id", "=", pipeline.id)
      .orderBy("stage_order", "asc")
      .limit(1)
      .executeTakeFirstOrThrow();
    const opportunity = await trx
      .insertInto("opportunities")
      .values({
        organization_id: organizationId,
        name: `Oportunidade alvo ${stamp}`,
        company_id: company.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        owner_user_id: ownerUserId,
        value: "10000",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return { companyId: company.id, opportunityId: opportunity.id };
  });
}

// =============================================================================================
// Entregável 3 — os dois `previousValue` que faltavam
// =============================================================================================

test("update_lead_field (achado A09): o desfazer volta ao VAZIO — o actionType mais aceito do inventário deixou de ser o que não se desfaz", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "leadvazio",
    "21.444.555/0001-40",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const owner = await userId(organizationId, adminEmail);

  // O caso de uso REAL do agente Qualidade do CRM: um lead sem contato nomeado. É por isso que
  // 39 de 39 entradas medidas no banco de dev tinham `previousValue` nulo.
  const leadId = await inTenant(organizationId, async (trx) => {
    const row = await trx
      .insertInto("leads")
      .values({
        organization_id: organizationId,
        contact_name: null,
        origin: "site",
        channel_handle: `lead-${stamp}@alvo.test`,
        message: "Quero uma proposta",
        owner_user_id: owner,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return row.id;
  });

  const aiRunId = await createAiRun(organizationId, {
    agentKey: "qualidade-crm",
    targetType: "lead",
    targetId: leadId,
  });

  // A ação real, pelo caminho da APROVAÇÃO (update_lead_field nunca é automático nesta fase —
  // ele é elegível, mas quem o liga é o dono, e este teste é sobre o desfazer).
  const approvalId = await seedPendingApproval(organizationId, {
    aiRunId,
    actionType: "update_lead_field",
    actionArgs: { field: "contact_name", value: `Nome Descoberto ${stamp}` },
    relatedLeadId: leadId,
  });
  await decideApproval(request, headers, organizationId, approvalId, "aprovado");

  const depois = await leadContactName(organizationId, leadId);
  expect(depois).toBe(`Nome Descoberto ${stamp}`);

  const entries = await undoEntries(organizationId, aiRunId);
  expect(entries).toHaveLength(1);
  const payload = parsePayload(entries[0].undoPayload);
  // O executor continua gravando o valor anterior exatamente como sempre gravou: nulo.
  expect(payload.previousValue).toBeNull();

  // E é justamente esta chamada que devolvia 409 antes desta fase.
  const undone = await request.post(`${API}/ai-actions/${entries[0].id}/undo`, { headers });
  expect(undone.ok(), await undone.text()).toBeTruthy();
  expect(await leadContactName(organizationId, leadId)).toBeNull();
});

test("draft_communication_reply.contactUpdate: o merge de telefone guarda o array anterior e o desfazer restaura exatamente ele", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "contato",
    "21.555.666/0001-50",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const owner = await userId(organizationId, adminEmail);

  const telefoneAntigo = "+55 11 90000-1111";
  const telefoneNovo = "+55 11 98888-2222";
  const contatoEmail = `pessoa.${stamp}@alvo.test`;
  const { companyId, communicationId, personId } = await seedEmailThreadWithContact(
    organizationId,
    owner,
    { stamp, contatoEmail, telefoneAntigo },
  );

  const aiRunId = await createAiRun(organizationId, {
    agentKey: "comunicacao",
    targetType: "company",
    targetId: companyId,
  });
  const approvalId = await seedPendingApproval(organizationId, {
    aiRunId,
    actionType: "draft_communication_reply",
    actionArgs: {
      body: `Rascunho real da Fase 1 ${stamp}`,
      contactUpdate: { email: contatoEmail, field: "phone", value: telefoneNovo },
    },
    relatedCompanyId: companyId,
    communicationId,
  });
  await decideApproval(request, headers, organizationId, approvalId, "aprovado");

  // O merge aconteceu de verdade: os dois telefones, sem perder o que já existia.
  const depois = await personPhones(organizationId, personId);
  expect(depois.sort()).toEqual([telefoneAntigo, telefoneNovo].sort());

  const entries = await undoEntries(organizationId, aiRunId);
  const contactEntry = entries.find((entry) => entry.entityTable === "people");
  expect(contactEntry, "o merge de contato precisa ter entrada de desfazer").toBeDefined();
  const payload = parsePayload(contactEntry!.undoPayload);
  // O que faltava até esta fase, e sem o que o desfazer recusava: o estado anterior INTEIRO.
  expect(payload.previousPhones).toEqual([telefoneAntigo]);

  const undone = await request.post(`${API}/ai-actions/${contactEntry!.id}/undo`, { headers });
  expect(undone.ok(), await undone.text()).toBeTruthy();
  expect(await personPhones(organizationId, personId)).toEqual([telefoneAntigo]);
});

// =============================================================================================
// Entregável 4 — WhatsApp pelo mesmo caminho
// =============================================================================================

test("WhatsApp pelo mesmo caminho: o rascunho vai para a conversa que o originou (não para a mais recente da empresa), e nada é enviado", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "whatsapp",
    "21.666.777/0001-60",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const owner = await userId(organizationId, adminEmail);

  // A empresa tem as DUAS conversas, e a de e-mail é a mais recente. Antes desta fase, uma
  // sugestão nascida do WhatsApp gravaria a nota interna na thread de e-mail — a conversa
  // errada, no canal errado.
  const { companyId, whatsappId, emailId } = await seedTwoChannelThreads(
    organizationId,
    owner,
    stamp,
  );

  const aiRunId = await createAiRun(organizationId, {
    agentKey: "comunicacao",
    targetType: "company",
    targetId: companyId,
  });
  const corpo = `Rascunho de WhatsApp da Fase 1 ${stamp}`;
  const approvalId = await seedPendingApproval(organizationId, {
    aiRunId,
    actionType: "draft_communication_reply",
    actionArgs: { body: corpo },
    relatedCompanyId: companyId,
    // É este campo, que passou a viajar do gatilho até aqui, que resolve o canal.
    communicationId: whatsappId,
  });
  await decideApproval(request, headers, organizationId, approvalId, "aprovado");

  const mensagens = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("communication_messages")
      .select([
        "communication_id as communicationId",
        "kind",
        "direction",
        "delivery_status as deliveryStatus",
        "body",
      ])
      .where("body", "=", corpo)
      .execute(),
  );
  expect(mensagens).toHaveLength(1);
  // Na conversa de WhatsApp, e não na de e-mail (que é a mais recente).
  expect(mensagens[0].communicationId).toBe(whatsappId);
  expect(mensagens[0].communicationId).not.toBe(emailId);
  // D02: nota interna, nunca envio. `kind: 'text'` num canal WhatsApp é o que dispararia a
  // Cloud API — e é exatamente o que não acontece aqui.
  // O que prova o não-envio é o `kind`, e não a direção: uma nota interna escrita pelo time é
  // `outbound` por natureza (parte do lado de cá da conversa), e `CommunicationsService
  // .sendMessage` só chama a Cloud API do WhatsApp quando `kind === "text"`. `delivery_status`
  // nulo é a confirmação do outro lado: nada foi entregue a ninguém.
  expect(mensagens[0].kind).toBe("note");
  expect(mensagens[0].deliveryStatus).toBeNull();
});

test("D02 é permanente: draft_communication_reply é recusado pelo caminho automático mesmo tendo desfazer que reverte de fato", async ({
  request,
}) => {
  test.setTimeout(120_000);
  const { organizationId } = await bootstrapOrg(request, "d02", "21.777.888/0001-70");
  const aiRunId = await createAiRun(organizationId, {
    agentKey: "comunicacao",
    targetType: null,
    targetId: null,
  });
  const response = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders(),
    data: {
      organizationId,
      actionType: "draft_communication_reply",
      agentKey: "comunicacao",
      actionArgs: { body: "não deveria sair" },
      aiRunId,
    },
  });
  // Nunca `automatico` — e a recusa é a mesma antes e depois de o desfazer ter passado a
  // funcionar, porque reversível e promovível são eixos diferentes.
  expect(response.ok(), await response.text()).toBeTruthy();
  expect((await response.json()).mode).toBe("aprovacao");
});

// =============================================================================================
// Prova visual — a tela de Autonomia mudou: dois vereditos passaram a `reverte`
// =============================================================================================

test("capturas da Fase 1 em 1440, 1024, 768 e 360", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { adminEmail } = await bootstrapOrg(request, "visual", "21.888.999/0001-80");
  await login(page, adminEmail);
  await page.goto("/app/admin/ai/autonomy");
  await expect(page.getByText("Aceitação por tipo de ação")).toBeVisible({ timeout: 15_000 });

  for (const [largura, altura] of [
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [360, 780],
  ] as const) {
    await page.setViewportSize({ width: largura, height: altura });
    await page.waitForTimeout(400);
    // Achado A13 do §5.0: quem rola no AppShell é o `<main>`, não o documento. Medir
    // `document.documentElement` passava com folga enquanto a captura mostrava a tela cortada.
    const transbordo = await page.evaluate(() => {
      const main = document.querySelector("main");
      if (!main) return { scrollWidth: 0, clientWidth: 1 };
      return { scrollWidth: main.scrollWidth, clientWidth: main.clientWidth };
    });
    expect(
      transbordo.scrollWidth,
      `a tela de Autonomia transborda em ${largura}px (main: ${transbordo.scrollWidth} > ${transbordo.clientWidth})`,
    ).toBeLessThanOrEqual(transbordo.clientWidth + 1);
    await page.screenshot({
      path: `test-results/fase1-autonomia-${largura}.png`,
      fullPage: true,
    });
  }
});

// =============================================================================================
// Helpers de fixture
// =============================================================================================

function parsePayload(raw: unknown): Record<string, unknown> {
  return (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown>;
}

async function leadContactName(organizationId: string, leadId: string): Promise<string | null> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("leads")
      .select(["contact_name as contactName"])
      .where("id", "=", leadId)
      .executeTakeFirstOrThrow();
    return row.contactName;
  });
}

async function personPhones(organizationId: string, personId: string): Promise<string[]> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("people")
      .select(["phones"])
      .where("id", "=", personId)
      .executeTakeFirstOrThrow();
    return row.phones;
  });
}

/**
 * Uma aprovação de IA pendente, com o MESMO payload que `runAiAgentActivity` grava — inclusive
 * o `communicationId` que passou a viajar nesta fase.
 */
async function seedPendingApproval(
  organizationId: string,
  params: {
    aiRunId: string;
    actionType: string;
    actionArgs: Record<string, unknown>;
    relatedLeadId?: string | null;
    relatedOpportunityId?: string | null;
    relatedCompanyId?: string | null;
    communicationId?: string | null;
  },
): Promise<string> {
  return inTenant(organizationId, async (trx) => {
    const approval = await trx
      .insertInto("approvals")
      .values({
        organization_id: organizationId,
        category: "ia",
        subject: `Sugestão real ${params.actionType}`,
        requested_by_user_id: null,
        related_lead_id: params.relatedLeadId ?? null,
        related_opportunity_id: params.relatedOpportunityId ?? null,
        related_company_id: params.relatedCompanyId ?? null,
        status: "pendente",
        evidence: null,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("approval_items")
      .values({
        organization_id: organizationId,
        approval_id: approval.id,
        proposal_item_id: null,
        label: `Sugestão real ${params.actionType}`,
        status: "pendente",
        payload: JSON.stringify({
          agentKey: "comunicacao",
          aiRunId: params.aiRunId,
          actionType: params.actionType,
          actionArgs: params.actionArgs,
          communicationId: params.communicationId ?? null,
        }),
      })
      .execute();
    return approval.id;
  });
}

/** Decide o único item pendente de uma aprovação, pela API real — o efeito roda no listener. */
async function decideApproval(
  request: APIRequestContext,
  headers: Record<string, string>,
  organizationId: string,
  approvalId: string,
  decision: "aprovado" | "rejeitado",
) {
  const itemId = await inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("approval_items")
      .select(["id"])
      .where("approval_id", "=", approvalId)
      .where("status", "=", "pendente")
      .executeTakeFirstOrThrow();
    return row.id;
  });
  const response = await request.patch(`${API}/approvals/${approvalId}/items/${itemId}`, {
    headers,
    data: { status: decision },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function seedEmailThreadWithContact(
  organizationId: string,
  ownerUserId: string,
  params: { stamp: number; contatoEmail: string; telefoneAntigo: string },
) {
  return inTenant(organizationId, async (trx) => {
    const company = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        name: `Empresa contato ${params.stamp}`,
        domain: `alvo${params.stamp}.test`,
        owner_user_id: ownerUserId,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const person = await trx
      .insertInto("people")
      .values({
        organization_id: organizationId,
        name: `Pessoa ${params.stamp}`,
        emails: [params.contatoEmail],
        phones: [params.telefoneAntigo],
        status: "ativo",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("company_people")
      .values({
        organization_id: organizationId,
        company_id: company.id,
        person_id: person.id,
        is_current: true,
        link_type: "funcionario",
      })
      .execute();
    const communication = await trx
      .insertInto("communications")
      .values({
        organization_id: organizationId,
        channel: "email",
        contact_email: params.contatoEmail,
        contact_name: `Pessoa ${params.stamp}`,
        company_id: company.id,
        status: "aguardando_humano",
        last_message_at: new Date().toISOString(),
        last_message_preview: "mensagem real",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("communication_messages")
      .values({
        organization_id: organizationId,
        communication_id: communication.id,
        direction: "inbound",
        kind: "text",
        body: "Segue meu telefone novo",
        sent_at: new Date().toISOString(),
      })
      .execute();
    return { companyId: company.id, communicationId: communication.id, personId: person.id };
  });
}

/** Uma empresa com conversa de WhatsApp E de e-mail, com a de e-mail MAIS RECENTE. */
async function seedTwoChannelThreads(organizationId: string, ownerUserId: string, stamp: number) {
  return inTenant(organizationId, async (trx) => {
    const company = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        name: `Empresa dois canais ${stamp}`,
        domain: `doiscanais${stamp}.test`,
        owner_user_id: ownerUserId,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const whatsapp = await trx
      .insertInto("communications")
      .values({
        organization_id: organizationId,
        channel: "whatsapp",
        contact_phone: "+5511970001111",
        contact_name: `Cliente WhatsApp ${stamp}`,
        company_id: company.id,
        status: "aguardando_humano",
        last_message_at: new Date(Date.now() - 60_000).toISOString(),
        last_message_preview: "mensagem de whatsapp",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const email = await trx
      .insertInto("communications")
      .values({
        organization_id: organizationId,
        channel: "email",
        contact_email: `email.${stamp}@doiscanais.test`,
        contact_name: `Cliente E-mail ${stamp}`,
        company_id: company.id,
        status: "aguardando_humano",
        // MAIS recente de propósito: é o que faria o executor antigo escolher esta.
        last_message_at: new Date().toISOString(),
        last_message_preview: "mensagem de e-mail",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    for (const [communicationId, body] of [
      [whatsapp.id, "Oi, quero saber do orçamento"],
      [email.id, "Segue o documento"],
    ] as const) {
      await trx
        .insertInto("communication_messages")
        .values({
          organization_id: organizationId,
          communication_id: communicationId,
          direction: "inbound",
          kind: "text",
          body,
          sent_at: new Date().toISOString(),
        })
        .execute();
    }
    return { companyId: company.id, whatsappId: whatsapp.id, emailId: email.id };
  });
}
