import "dotenv/config";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createDb, createPool, withTenant, type Db } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Fase 4 do doc 20 ("Fila de trabalho decidida") — a pauta do dia contra dado real.
 *
 * O que se prova: que a pauta ORDENA por urgência real e que cada item traz o motivo com o
 * número que o produziu. Uma lista ordenada sem motivo é o que o vendedor já tinha — é essa
 * diferença que o achado A06 nomeia, e é ela que este teste verifica.
 */
const API = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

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
  const adminEmail = `admin@autonomia4-${slug}-${stamp}.test`;
  const response = await request.post(`${API}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${slug}`, email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: `Autonomia4 ${slug} ${stamp}`,
        razaoSocial: `Autonomia4 ${slug} ${stamp} Ltda`,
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

/**
 * Três situações reais, com números diferentes de propósito: uma tarefa vencida há muito, uma
 * oportunidade parada, e uma oportunidade sem lacuna nenhuma (que NÃO pode aparecer).
 */
async function seedDia(organizationId: string, ownerId: string, stamp: number) {
  return inTenant(organizationId, async (trx) => {
    const company = await trx
      .insertInto("companies")
      .values({
        organization_id: organizationId,
        name: `Empresa Pauta ${stamp}`,
        owner_user_id: ownerId,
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

    const dias = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

    const parada = await trx
      .insertInto("opportunities")
      .values({
        organization_id: organizationId,
        name: `Oportunidade parada ${stamp}`,
        company_id: company.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        owner_user_id: ownerId,
        value: "50000",
        status: "aberta",
        last_contact_at: dias(30),
        next_action: "follow-up",
        expected_close_date: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Sem lacuna e com contato recente — não deve entrar na pauta.
    const saudavel = await trx
      .insertInto("opportunities")
      .values({
        organization_id: organizationId,
        name: `Oportunidade saudável ${stamp}`,
        company_id: company.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        owner_user_id: ownerId,
        value: "80000",
        status: "aberta",
        last_contact_at: dias(1),
        next_action: "enviar proposta",
        expected_close_date: new Date(Date.now() + 20 * 86_400_000).toISOString(),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const tarefa = await trx
      .insertInto("tasks")
      .values({
        organization_id: organizationId,
        title: `Tarefa vencida ${stamp}`,
        assignee_user_id: ownerId,
        created_by_user_id: ownerId,
        due_at: dias(10),
        origin: "manual",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    return { paradaId: parada.id, saudavelId: saudavel.id, tarefaId: tarefa.id };
  });
}

// =============================================================================================

test("a pauta ordena por urgência real, e cada item diz o motivo com o número que o produziu", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "pauta",
    "24.111.222/0001-11",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const owner = await userId(organizationId, adminEmail);
  const { paradaId, saudavelId, tarefaId } = await seedDia(organizationId, owner, stamp);

  const response = await request.get(`${API}/today/agenda`, { headers });
  expect(response.ok(), await response.text()).toBeTruthy();
  const pauta = (await response.json()) as Array<{
    kind: string;
    title: string;
    reason: string;
    weight: number;
    route: string;
    actionLabel: string;
    entityId: string | null;
  }>;

  // Nenhum item entra sem motivo e sem ação pronta — é a diferença entre pauta e lista.
  expect(pauta.length).toBeGreaterThan(0);
  for (const item of pauta) {
    expect(item.reason, `item sem motivo: ${item.title}`).toBeTruthy();
    expect(item.route, `item sem ação: ${item.title}`).toBeTruthy();
    expect(item.actionLabel).toBeTruthy();
  }

  // A ordem é decrescente por peso — e o peso sai do próprio motivo.
  const pesos = pauta.map((i) => i.weight);
  expect([...pesos].sort((a, b) => b - a)).toEqual(pesos);

  // A tarefa vencida há 10 dias está na pauta, e o motivo cita o número real.
  const tarefa = pauta.find((i) => i.entityId === tarefaId);
  expect(tarefa, "a tarefa vencida precisa estar na pauta").toBeDefined();
  expect(tarefa!.kind).toBe("tarefa_vencida");
  expect(tarefa!.reason).toContain("10");

  // A oportunidade parada há 30 dias também, e vem DEPOIS da tarefa (peso menor).
  const parada = pauta.find((i) => i.entityId === paradaId);
  expect(parada, "a oportunidade parada precisa estar na pauta").toBeDefined();
  expect(parada!.kind).toBe("oportunidade_parada");
  expect(parada!.reason).toContain("30");
  expect(tarefa!.weight).toBeGreaterThan(parada!.weight);

  // E a oportunidade sem lacuna nenhuma NÃO aparece — pauta não é lista de tudo.
  expect(pauta.find((i) => i.entityId === saudavelId)).toBeUndefined();
});

test("o assistente comercial ganhou os sinais que faltavam, e eles são escopados ao vendedor", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { adminEmail } = await bootstrapOrg(request, "sinais", "24.222.333/0001-22");
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };

  const response = await request.get(`${API}/ai/agents`, { headers });
  expect(response.ok(), await response.text()).toBeTruthy();
  const agents = (await response.json()) as Array<{
    key: string;
    tools?: string[];
    readsOrgWideData?: boolean;
  }>;
  const assistente = agents.find((a) => a.key === "assistente-comercial");
  expect(assistente, "o assistente comercial precisa estar no catálogo").toBeDefined();

  // Achado A06 resolvido: ele deixou de só listar.
  expect(assistente!.tools).toContain("list_my_stalled_opportunities");
  expect(assistente!.tools).toContain("list_my_pipeline_gaps");

  // E a armadilha evitada: os sinais são ESCOPADOS ao viewer. Se fossem as versões org-wide
  // (`query_stage_bottlenecks`/`query_pipeline_hygiene`), este agente passaria a exigir
  // `reports.view` — e ele é o agente do vendedor comum.
  expect(assistente!.tools).not.toContain("query_stage_bottlenecks");
  expect(assistente!.tools).not.toContain("query_pipeline_hygiene");
  if (assistente!.readsOrgWideData !== undefined) {
    expect(assistente!.readsOrgWideData).toBe(false);
  }
});
