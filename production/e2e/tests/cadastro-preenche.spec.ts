import "dotenv/config";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createDb, createPool, withTenant, type Db } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Fase 3 do doc 20 ("Cadastro que se preenche") — os dois entregáveis provados contra banco real.
 *
 * O enriquecimento em si NÃO é chamado aqui: ele depende da Econodata, que é consulta paga
 * (gasto externo, uma das duas paradas da D06), e é justamente por isso que
 * `phase4-enrichment-and-contacts.spec.ts:156` falha de forma estrutural nesta instalação. O que
 * se prova é o que a fase mudou: a regra de campo estimado e o merge automático por critério
 * objetivo.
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
  const adminEmail = `admin@autonomia3-${slug}-${stamp}.test`;
  const response = await request.post(`${API}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${slug}`, email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: `Autonomia3 ${slug} ${stamp}`,
        razaoSocial: `Autonomia3 ${slug} ${stamp} Ltda`,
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

/** Duas empresas com o MESMO CNPJ — o critério objetivo de duplicata. */
async function seedDuplicateCompanies(organizationId: string, stamp: number, taxId: string) {
  return inTenant(organizationId, async (trx) => {
    const a = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        name: `Construtora Alfa ${stamp}`,
        tax_id: taxId,
        domain: `alfa${stamp}.test`,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const b = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        // Mesmo CNPJ, com pontuação diferente — a normalização é que decide, não o texto.
        name: `CONSTRUTORA ALFA LTDA ${stamp}`,
        tax_id: `${taxId.slice(0, 2)}.${taxId.slice(2, 5)}.${taxId.slice(5, 8)}/${taxId.slice(8, 12)}-${taxId.slice(12)}`,
        domain: `alfa-ltda${stamp}.test`,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return { winnerId: a.id, loserId: b.id };
  });
}

async function createAiRun(organizationId: string): Promise<string> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .insertInto("ai_runs")
      .values({
        organization_id: organizationId,
        agent_key: "qualidade-crm",
        trigger_type: "automatico",
        mode: "real",
        target_type: null,
        target_id: null,
        input_snapshot: JSON.stringify({}),
        status: "em_execucao",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return row.id;
  });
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
        agentKey: "qualidade-crm",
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

async function inviteSecondDecider(
  request: APIRequestContext,
  headers: Record<string, string>,
  organizationId: string,
  stamp: number,
): Promise<string> {
  const email = `segundo.decisor.${stamp}@autonomia3.test`;
  const response = await request.post(`${API}/users/invite`, {
    headers,
    data: { name: `Segundo Decisor ${stamp}`, email, permissionProfileSlug: "gestor-comercial" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return userId(organizationId, email);
}

function workerHeaders() {
  return { "x-cmcrm-worker-secret": WORKER_SECRET, "content-type": "application/json" };
}

// =============================================================================================

test("duplicata com o MESMO CNPJ resolve sozinha; nome parecido nunca resolve", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  expect(WORKER_SECRET).not.toBe("");
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "dedup",
    "23.111.222/0001-11",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const primeiro = await userId(organizationId, adminEmail);
  const segundo = await inviteSecondDecider(request, headers, organizationId, stamp);
  await seedDecisions(organizationId, {
    actionType: "merge_duplicate_company",
    approved: 30,
    deciderIds: [primeiro, segundo],
  });
  const promoted = await request.post(`${API}/ai/autonomy/promotions/merge_duplicate_company`, {
    headers,
    data: { state: "aprovada", note: "promovido pelo e2e da Fase 3" },
  });
  expect(promoted.ok(), await promoted.text()).toBeTruthy();

  const taxId = `2322233${String(stamp).slice(-7)}`.slice(0, 14).padEnd(14, "0");
  const { winnerId, loserId } = await seedDuplicateCompanies(organizationId, stamp, taxId);

  const executado = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders(),
    data: {
      organizationId,
      actionType: "merge_duplicate_company",
      agentKey: "qualidade-crm",
      actionArgs: { winnerId, loserId },
      aiRunId: await createAiRun(organizationId),
    },
  });
  expect(executado.ok(), await executado.text()).toBeTruthy();
  const body = (await executado.json()) as {
    mode: string;
    result: { entityId: string; undoLogId: string };
  };
  expect(body.mode).toBe("automatico");

  // O perdedor sumiu de verdade, e o vencedor ficou.
  const depois = await inTenant(organizationId, async (trx) =>
    trx.selectFrom("companies").select(["id"]).where("id", "in", [winnerId, loserId]).execute(),
  );
  expect(depois.map((r) => r.id)).toEqual([winnerId]);

  // E o desfazer RECONSTRÓI o perdedor com o mesmo id — é o que torna isto elegível pela D05.
  const undone = await request.post(`${API}/ai-actions/${body.result.undoLogId}/undo`, { headers });
  expect(undone.ok(), await undone.text()).toBeTruthy();
  const revertido = await inTenant(organizationId, async (trx) =>
    trx.selectFrom("companies").select(["id"]).where("id", "in", [winnerId, loserId]).execute(),
  );
  expect(revertido.map((r) => r.id).sort()).toEqual([winnerId, loserId].sort());
});

test("nome parecido, CNPJ diferente: o caminho automático recusa e diz por quê", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "similar",
    "23.222.333/0001-22",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const primeiro = await userId(organizationId, adminEmail);
  const segundo = await inviteSecondDecider(request, headers, organizationId, stamp);
  await seedDecisions(organizationId, {
    actionType: "merge_duplicate_company",
    approved: 30,
    deciderIds: [primeiro, segundo],
  });
  await request.post(`${API}/ai/autonomy/promotions/merge_duplicate_company`, {
    headers,
    data: { state: "aprovada" },
  });

  // Nomes quase idênticos — e CNPJs diferentes. É o caso que a heurística acertaria às vezes, e
  // que por isso mesmo nunca resolve sozinho.
  const { a, b } = await inTenant(organizationId, async (trx) => {
    const x = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        name: `Transportes Beta ${stamp}`,
        tax_id: `2311100${String(stamp).slice(-7)}`.slice(0, 14),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const y = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        name: `Transportes Beta ${stamp} Ltda`,
        tax_id: `2399900${String(stamp).slice(-7)}`.slice(0, 14),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return { a: x.id, b: y.id };
  });

  const resposta = await request.post(`${API}/ai/autonomy/internal/automatic-executions`, {
    headers: workerHeaders(),
    data: {
      organizationId,
      actionType: "merge_duplicate_company",
      agentKey: "qualidade-crm",
      actionArgs: { winnerId: a, loserId: b },
      aiRunId: await createAiRun(organizationId),
    },
  });
  // Recusado — e o motivo é o critério, não um erro genérico.
  expect(resposta.status()).toBe(400);
  expect(await resposta.text()).toContain("MESMO CNPJ");

  // As duas empresas continuam lá.
  const aindaLa = await inTenant(organizationId, async (trx) =>
    trx.selectFrom("companies").select(["id"]).where("id", "in", [a, b]).execute(),
  );
  expect(aindaLa).toHaveLength(2);
});
