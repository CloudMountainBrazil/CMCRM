import "dotenv/config";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createDb, createPool, withTenant, type Db } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Fase 2 do doc 20 ("Triagem de lead inbound") — validação real contra API e banco.
 *
 * O que se prova aqui: o executor de `triage_inbound_lead`, a validação do responsável escolhido
 * pelo modelo, o desfazer que volta os três campos ao estado exato de antes, e a D02 valendo no
 * canal em que ela é mais tentadora de violar — o rascunho fica como nota interna e nunca é
 * enviado.
 *
 * O que NÃO se prova aqui, e está no §5.2: o agente PROPONDO de verdade a partir de uma mensagem
 * real de WhatsApp. Isso exige credencial da Cloud API (gasto externo, uma das duas paradas da
 * D06) e chamada paga de LLM por rodada. O caminho do gatilho até o executor é exercitado, o que
 * falta é o elo do modelo.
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
  const adminEmail = `admin@autonomia2-${slug}-${stamp}.test`;
  const response = await request.post(`${API}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${slug}`, email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: `Autonomia2 ${slug} ${stamp}`,
        razaoSocial: `Autonomia2 ${slug} ${stamp} Ltda`,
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

/** Um lead de WhatsApp recém-chegado, e a conversa que o originou — o que a ingestão cria. */
async function seedInbound(organizationId: string, stamp: number) {
  return inTenant(organizationId, async (trx) => {
    const waId = `55119${String(stamp).slice(-8)}`;
    const communication = await trx
      .insertInto("communications")
      .values({
        organization_id: organizationId,
        channel: "whatsapp",
        contact_phone: waId,
        contact_name: null,
        status: "aguardando_humano",
        last_message_at: new Date().toISOString(),
        last_message_preview: "Oi, queria um orçamento",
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
        body: "Oi, aqui é a Marina da Construtora Alfa. Queria um orçamento para 200 licenças.",
        wa_message_id: `wamid.${stamp}`,
        sent_at: new Date().toISOString(),
      })
      .execute();
    const lead = await trx
      .insertInto("leads")
      .values({
        organization_id: organizationId,
        contact_name: null,
        origin: "whatsapp",
        status: "novo",
        channel_handle: waId,
        message: "Oi, aqui é a Marina da Construtora Alfa. Queria um orçamento para 200 licenças.",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return { leadId: lead.id, communicationId: communication.id, waId };
  });
}

async function seedPendingApproval(
  organizationId: string,
  params: {
    aiRunId: string;
    actionArgs: Record<string, unknown>;
    relatedLeadId: string;
    communicationId: string;
  },
): Promise<string> {
  return inTenant(organizationId, async (trx) => {
    const approval = await trx
      .insertInto("approvals")
      .values({
        organization_id: organizationId,
        category: "ia",
        subject: "Triagem de lead inbound",
        requested_by_user_id: null,
        related_lead_id: params.relatedLeadId,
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
        label: "Triagem de lead inbound",
        status: "pendente",
        payload: JSON.stringify({
          agentKey: "atendimento-inicial-whatsapp",
          aiRunId: params.aiRunId,
          actionType: "triage_inbound_lead",
          actionArgs: params.actionArgs,
          communicationId: params.communicationId,
        }),
      })
      .execute();
    return approval.id;
  });
}

async function decideApproval(
  request: APIRequestContext,
  headers: Record<string, string>,
  organizationId: string,
  approvalId: string,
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
    data: { status: "aprovado" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function createAiRun(organizationId: string, leadId: string): Promise<string> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .insertInto("ai_runs")
      .values({
        organization_id: organizationId,
        agent_key: "atendimento-inicial-whatsapp",
        trigger_type: "mensagem-inbound",
        mode: "real",
        target_type: "lead",
        target_id: leadId,
        input_snapshot: JSON.stringify({ targetType: "lead", targetId: leadId }),
        status: "em_execucao",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

async function readLead(organizationId: string, leadId: string) {
  return inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("leads")
      .select(["status", "contact_name as contactName", "owner_user_id as ownerUserId", "origin"])
      .where("id", "=", leadId)
      .executeTakeFirstOrThrow(),
  );
}

// =============================================================================================

test("triagem real: qualifica, roteia e deixa a resposta pronta — e o rascunho nunca é enviado (D02)", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "triagem",
    "22.111.222/0001-11",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const owner = await userId(organizationId, adminEmail);
  const { leadId, communicationId } = await seedInbound(organizationId, stamp);

  const antes = await readLead(organizationId, leadId);
  expect(antes.status).toBe("novo");
  expect(antes.contactName).toBeNull();
  expect(antes.ownerUserId).toBeNull();

  const aiRunId = await createAiRun(organizationId, leadId);
  const corpo = `Oi Marina! Recebi seu pedido de orçamento para 200 licenças ${stamp}.`;
  const approvalId = await seedPendingApproval(organizationId, {
    aiRunId,
    relatedLeadId: leadId,
    communicationId,
    actionArgs: {
      qualification: { status: "qualificado", contactName: "Marina" },
      routing: { ownerUserId: owner },
      reply: { body: corpo },
    },
  });
  await decideApproval(request, headers, organizationId, approvalId);

  // As três sub-ações aconteceram de verdade.
  const depois = await readLead(organizationId, leadId);
  expect(depois.status).toBe("qualificado");
  expect(depois.contactName).toBe("Marina");
  expect(depois.ownerUserId).toBe(owner);

  // D02: o rascunho existe na conversa e é NOTA INTERNA — `kind: 'text'` num canal WhatsApp é o
  // que dispararia a Cloud API, e é exatamente o que não acontece.
  const mensagens = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("communication_messages")
      .select(["communication_id as communicationId", "kind", "delivery_status as deliveryStatus"])
      .where("body", "=", corpo)
      .execute(),
  );
  expect(mensagens).toHaveLength(1);
  expect(mensagens[0].communicationId).toBe(communicationId);
  expect(mensagens[0].kind).toBe("note");
  expect(mensagens[0].deliveryStatus).toBeNull();

  // E o desfazer volta os TRÊS campos ao estado exato de antes — inclusive aos nulos.
  const entries = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("ai_action_undo_log")
      .select(["id", "entity_table as entityTable"])
      .where("ai_run_id", "=", aiRunId)
      .execute(),
  );
  const leadEntry = entries.find((e) => e.entityTable === "leads");
  expect(leadEntry, "a triagem precisa ter entrada de desfazer").toBeDefined();
  const undone = await request.post(`${API}/ai-actions/${leadEntry!.id}/undo`, { headers });
  expect(undone.ok(), await undone.text()).toBeTruthy();

  const revertido = await readLead(organizationId, leadId);
  expect(revertido.status).toBe("novo");
  expect(revertido.contactName).toBeNull();
  expect(revertido.ownerUserId).toBeNull();
});

test("o responsável vem de list_assignable_users, e um id inventado não roteia nada", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "roteamento",
    "22.222.333/0001-22",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const { leadId, communicationId } = await seedInbound(organizationId, stamp);
  const aiRunId = await createAiRun(organizationId, leadId);

  // Um id de usuário com formato válido, mas que não existe nesta organização — exatamente o
  // que uma alucinação do modelo produz.
  const approvalId = await seedPendingApproval(organizationId, {
    aiRunId,
    relatedLeadId: leadId,
    communicationId,
    actionArgs: {
      qualification: { status: "em-qualificacao" },
      routing: { ownerUserId: "00000000-0000-4000-8000-000000000000" },
    },
  });
  await decideApproval(request, headers, organizationId, approvalId);

  const depois = await readLead(organizationId, leadId);
  // A qualificação real passou...
  expect(depois.status).toBe("em-qualificacao");
  // ...e o roteamento com id inventado NÃO gravou nada.
  expect(depois.ownerUserId).toBeNull();

  const run = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("ai_runs")
      .select(["status", "output"])
      .where("id", "=", aiRunId)
      .executeTakeFirstOrThrow(),
  );
  expect(run.status).toBe("executado");
  const output = (typeof run.output === "string" ? JSON.parse(run.output) : run.output) as {
    failures?: string[];
  };
  // A recusa é visível e diz o motivo — não é um 500 nem um silêncio.
  expect(JSON.stringify(output.failures ?? [])).toContain("não é um usuário ativo");
});

test("triage_inbound_lead pelo caminho automático: sem promoção não executa, e com promoção não cria aprovação", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  expect(WORKER_SECRET).not.toBe("");
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "automatico",
    "22.333.444/0001-33",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const owner = await userId(organizationId, adminEmail);
  const { leadId, communicationId } = await seedInbound(organizationId, stamp);
  const aiRunId = await createAiRun(organizationId, leadId);

  const workerHeaders = {
    "x-cmcrm-worker-secret": WORKER_SECRET,
    "content-type": "application/json",
  };
  const corpo = { qualification: { status: "qualificado" }, routing: { ownerUserId: owner } };

  // Sem o dono ter promovido: a resposta é `aprovacao`, e nada acontece com o lead.
  const semPromocao = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders,
    data: {
      organizationId,
      actionType: "triage_inbound_lead",
      agentKey: "atendimento-inicial-whatsapp",
      actionArgs: corpo,
      targetType: "lead",
      targetId: leadId,
      aiRunId,
      communicationId,
    },
  });
  expect(semPromocao.ok(), await semPromocao.text()).toBeTruthy();
  expect((await semPromocao.json()).mode).toBe("aprovacao");
  expect((await readLead(organizationId, leadId)).status).toBe("novo");

  // Com a promoção do dono: executa direto, e NÃO cria fila para ninguém.
  const segundo = await inviteSecondDecider(request, headers, organizationId, stamp);
  await seedDecisions(organizationId, {
    actionType: "triage_inbound_lead",
    approved: 30,
    deciderIds: [owner, segundo],
  });
  const promoted = await request.post(`${API}/ai/autonomy/promotions/triage_inbound_lead`, {
    headers,
    data: { state: "aprovada", note: "promovido pelo e2e da Fase 2" },
  });
  expect(promoted.ok(), await promoted.text()).toBeTruthy();

  const pendentesAntes = await pendingApprovalItems(organizationId);
  const executado = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders,
    data: {
      organizationId,
      actionType: "triage_inbound_lead",
      agentKey: "atendimento-inicial-whatsapp",
      actionArgs: corpo,
      targetType: "lead",
      targetId: leadId,
      aiRunId: await createAiRun(organizationId, leadId),
      communicationId,
    },
  });
  expect(executado.ok(), await executado.text()).toBeTruthy();
  expect((await executado.json()).mode).toBe("automatico");

  const depois = await readLead(organizationId, leadId);
  expect(depois.status).toBe("qualificado");
  expect(depois.ownerUserId).toBe(owner);
  expect(await pendingApprovalItems(organizationId)).toBe(pendentesAntes);
});

async function inviteSecondDecider(
  request: APIRequestContext,
  headers: Record<string, string>,
  organizationId: string,
  stamp: number,
): Promise<string> {
  const email = `segundo.decisor.${stamp}@autonomia2.test`;
  const response = await request.post(`${API}/users/invite`, {
    headers,
    data: { name: `Segundo Decisor ${stamp}`, email, permissionProfileSlug: "gestor-comercial" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return userId(organizationId, email);
}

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
        subject: `Semente — ${params.actionType}`,
        requested_by_user_id: null,
        status: "pendente",
        evidence: null,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const rows = Array.from({ length: params.approved }, (_u, index) => ({
      organization_id: organizationId,
      approval_id: approval.id,
      proposal_item_id: null,
      label: `${params.actionType} semeado ${index}`,
      status: "aprovado",
      decided_by_user_id: params.deciderIds[index % params.deciderIds.length],
      decided_at: new Date().toISOString(),
      payload: JSON.stringify({
        agentKey: "atendimento-inicial-whatsapp",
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
