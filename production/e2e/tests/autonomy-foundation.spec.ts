import "dotenv/config";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createDb, createPool, withTenant, type Db } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Fase 0 do doc 20 ("Fundação de autonomia") — validação real dos cinco entregáveis, contra a
 * API e o banco de verdade, sem mock de nada.
 *
 * O que **não** é mockado e o que **é semeado**, porque a diferença importa: os mecanismos
 * (cálculo da taxa, limiar, promoção, execução automática, contrato de desfazer) rodam de
 * verdade, ponta a ponta. O que é semeado é o HISTÓRICO de decisões humanas — `approval_items`
 * já decididos, gravados direto no banco sob RLS. Gerar 30 decisões humanas reais através de
 * 30 execuções de agente custaria meia hora de chamadas pagas de LLM para provar exatamente o
 * mesmo: que o limiar responde ao dado. O dado é real na forma e na origem (mesma tabela,
 * mesmas colunas, mesmos usuários reais da organização), só não veio de um clique.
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
  const adminEmail = `admin@autonomia0-${slug}-${stamp}.test`;
  const orgDisplayName = `Autonomia0 ${slug} ${stamp}`;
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
  expect(response.ok()).toBeTruthy();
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

/**
 * Semeia decisões reais de `approval_items` na organização. Uma `approvals` por lote (o
 * `approval_id` é NOT NULL) e um item por decisão, com o mesmo `payload` que o worker grava.
 */
async function seedDecisions(
  organizationId: string,
  params: {
    actionType: string;
    approved: number;
    rejected: number;
    pending: number;
    deciderIds: string[];
  },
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

    const rows: Array<Record<string, unknown>> = [];
    const push = (status: string, index: number) => {
      const decided = status !== "pendente";
      rows.push({
        organization_id: organizationId,
        approval_id: approval.id,
        proposal_item_id: null,
        label: `${params.actionType} semeado ${status} ${index}`,
        status,
        decided_by_user_id: decided ? params.deciderIds[index % params.deciderIds.length] : null,
        decided_at: decided ? new Date().toISOString() : null,
        payload: JSON.stringify({
          agentKey: "qualidade-crm",
          aiRunId: null,
          actionType: params.actionType,
          actionArgs: {},
        }),
      });
    };
    for (let i = 0; i < params.approved; i += 1) push("aprovado", i);
    for (let i = 0; i < params.rejected; i += 1) push("rejeitado", i);
    for (let i = 0; i < params.pending; i += 1) push("pendente", i);
    if (rows.length > 0) {
      await trx
        .insertInto("approval_items")
        .values(rows as never)
        .execute();
    }
  });
}

async function inviteSecondDecider(
  request: APIRequestContext,
  headers: Record<string, string>,
  organizationId: string,
  stamp: number,
): Promise<string> {
  const email = `segundo.decisor.${stamp}@autonomia0.test`;
  const response = await request.post(`${API}/users/invite`, {
    headers,
    data: {
      name: `Segundo Decisor ${stamp}`,
      email,
      permissionProfileSlug: "gestor-comercial",
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", email)
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

async function adminUserId(organizationId: string, adminEmail: string): Promise<string> {
  return inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", adminEmail)
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

test("a métrica certa: a taxa ignora pendentes, e a pendência acumulada aparece separada", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { adminEmail, organizationId } = await bootstrapOrg(
    request,
    "metrica",
    "20.111.222/0001-33",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const decider = await adminUserId(organizationId, adminEmail);

  // 3 aprovados, 1 rejeitado, 5 pendentes. A métrica ingênua (`aprovados / itens`) diria 33,3%
  // e apresentaria os 5 esquecidos como se fossem recusa — é exatamente a mentira do achado A04.
  await seedDecisions(organizationId, {
    actionType: "create_task",
    approved: 3,
    rejected: 1,
    pending: 5,
    deciderIds: [decider],
  });

  const response = await request.get(`${API}/ai/autonomy/acceptance`, { headers });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as {
    windowDays: number;
    rows: Array<{
      actionType: string;
      approved: number;
      rejected: number;
      acceptanceRate: number | null;
      humanDecisions: number;
      pending: number;
      distinctDeciders: number;
      rejectionUpperBound: number | null;
    }>;
  };
  const row = body.rows.find((item) => item.actionType === "create_task");
  expect(row).toBeTruthy();
  expect(row!.approved).toBe(3);
  expect(row!.rejected).toBe(1);
  expect(row!.humanDecisions).toBe(4);
  // 3 / (3 + 1) = 75% — e NÃO 3 / 9 = 33,3%.
  expect(row!.acceptanceRate).toBeCloseTo(0.75, 5);
  expect(row!.pending).toBe(5);
  expect(row!.distinctDeciders).toBe(1);
  // Houve rejeição: a regra dos três não se aplica, e o campo tem que dizer isso com null em
  // vez de inventar um intervalo.
  expect(row!.rejectionUpperBound).toBeNull();

  // Um actionType sem NENHUMA decisão humana não tem taxa — nunca 0%, nunca 100%.
  const untouched = body.rows.find((item) => item.actionType === "sync_meeting_to_crm");
  expect(untouched?.acceptanceRate).toBeNull();
  expect(untouched?.humanDecisions).toBe(0);
});

test("elegibilidade lida do código: os seis vereditos, e o bloqueio permanente da D02", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { adminEmail } = await bootstrapOrg(request, "elegibilidade", "20.222.333/0001-44");
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };

  const response = await request.get(`${API}/ai/autonomy/eligibility`, { headers });
  expect(response.ok(), await response.text()).toBeTruthy();
  const rows = (await response.json()) as Array<{
    actionType: string;
    undoVerdict: string;
    eligible: boolean;
    blockedByD02: boolean;
  }>;
  const byType = new Map(rows.map((row) => [row.actionType, row]));

  // Reverte de fato — e `update_lead_field` entrou nesta lista na Fase 1 do doc 20, que
  // fechou a lacuna registrada aqui pela Fase 0 (achado A09): o desfazer recusava 39 de 39
  // entradas reais porque o caso de uso é preencher um campo VAZIO e o contrato não sabia
  // voltar ao vazio. Passou a saber.
  for (const actionType of [
    "create_task",
    "create_meeting_action_items",
    "mark_opportunity_at_risk",
    "sync_meeting_to_crm",
    "update_lead_field",
  ]) {
    expect(byType.get(actionType)?.undoVerdict, actionType).toBe("reverte");
    expect(byType.get(actionType)?.eligible, actionType).toBe(true);
  }

  // O caso que mostra que reversível e promovível são eixos DIFERENTES: o merge de campo de
  // contato também passou a reverter de fato na Fase 1 (o valor anterior é capturado), e
  // mesmo assim este actionType continua fora da promoção — para sempre, pela D02, qualquer
  // que seja a taxa de aceite. Perder essa distinção seria perder a decisão do dono.
  expect(byType.get("draft_communication_reply")?.undoVerdict).toBe("reverte");
  expect(byType.get("draft_communication_reply")?.blockedByD02).toBe(true);
  expect(byType.get("draft_communication_reply")?.eligible).toBe(false);

  // E a régua da D05 continua de pé mesmo sem nenhum caso real que a exercite hoje: nenhum
  // veredito com lacuna pode aparecer como elegível.
  for (const row of rows) {
    if (row.undoVerdict !== "reverte") expect(row.eligible, row.actionType).toBe(false);
  }
});

test("promoção só com o aval do dono: recusa abaixo do limiar, por D02 e por D05 — e aplica em ai_agent_settings quando passa", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "promocao",
    "20.333.444/0001-55",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const firstDecider = await adminUserId(organizationId, adminEmail);

  // 1) Abaixo do limiar: 4 decisões, 1 pessoa.
  await seedDecisions(organizationId, {
    actionType: "create_task",
    approved: 4,
    rejected: 0,
    pending: 0,
    deciderIds: [firstDecider],
  });
  const belowThreshold = await request.post(`${API}/ai/autonomy/promotions/create_task`, {
    headers,
    data: { state: "aprovada" },
  });
  expect(belowThreshold.status()).toBe(403);
  expect(await belowThreshold.text()).toContain("decisões humanas necessárias");

  // 2) D02: bloqueio permanente, independente de número.
  const blockedByD02 = await request.post(
    `${API}/ai/autonomy/promotions/draft_communication_reply`,
    { headers, data: { state: "aprovada" } },
  );
  expect(blockedByD02.status()).toBe(403);
  expect(await blockedByD02.text()).toContain("D02");

  // 3) D05: até a Fase 1 do doc 20, `update_lead_field` era o caso real de recusa por
  // "o desfazer não reverte de fato". Aquela fase fechou as DUAS lacunas do inventário, e hoje
  // nenhum actionType do produto é reprovado por D05 — não há caso real para exercitar aqui, e
  // inventar um mock de catálogo só para manter uma linha verde seria testar o mock.
  // A regra em si continua coberta, em dois lugares que não dependem do produto ter uma lacuna:
  // `autonomy-catalog.spec.ts` a exercita com um veredito sintético `reverte_com_lacuna`, e o
  // teste de elegibilidade acima exige que nenhum veredito diferente de `reverte` apareça como
  // elegível. O que se prova aqui é o que sobrou de real: este actionType passou a ser
  // recusado pelo LIMIAR, não mais pela reversibilidade.
  const semDecisoes = await request.post(`${API}/ai/autonomy/promotions/update_lead_field`, {
    headers,
    data: { state: "aprovada" },
  });
  expect(semDecisoes.status()).toBe(403);
  expect(await semDecisoes.text()).toContain("decisões humanas necessárias");

  // 4) Acima do limiar: 30 decisões no total, 2 pessoas distintas, sem nenhuma rejeição.
  const secondDecider = await inviteSecondDecider(request, headers, organizationId, stamp);
  await seedDecisions(organizationId, {
    actionType: "create_task",
    approved: 26,
    rejected: 0,
    pending: 0,
    deciderIds: [firstDecider, secondDecider],
  });

  const proposalsResponse = await request.get(`${API}/ai/autonomy/proposals`, { headers });
  expect(proposalsResponse.ok()).toBeTruthy();
  const { proposals } = (await proposalsResponse.json()) as {
    proposals: Array<{ actionType: string; meetsThreshold: boolean; blockers: string[] }>;
  };
  const createTask = proposals.find((item) => item.actionType === "create_task");
  expect(createTask?.blockers, JSON.stringify(createTask?.blockers)).toEqual([]);
  expect(createTask?.meetsThreshold).toBe(true);

  const promoted = await request.post(`${API}/ai/autonomy/promotions/create_task`, {
    headers,
    data: { state: "aprovada", note: "promovido pelo e2e da Fase 0" },
  });
  expect(promoted.ok(), await promoted.text()).toBeTruthy();

  // D03, segunda metade: o sistema aplica o aval em `ai_agent_settings`, por actionType.
  const applied = await inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("ai_agent_settings")
      .select(["auto_action_types as autoActionTypes", "autonomy_level as autonomyLevel"])
      .where("agent_key", "=", "qualidade-crm")
      .executeTakeFirst();
    return row;
  });
  const autoTypes =
    typeof applied?.autoActionTypes === "string"
      ? (JSON.parse(applied.autoActionTypes) as string[])
      : ((applied?.autoActionTypes ?? []) as string[]);
  expect(autoTypes).toContain("create_task");
  // `update_lead_field` é do MESMO agente e não foi promovido — a granularidade é por tipo de
  // ação, e promover um não arrasta o outro.
  expect(autoTypes).not.toContain("update_lead_field");

  // A trilha guarda a evidência do momento da decisão, não um ponteiro para a taxa de hoje.
  const trail = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("ai_autonomy_promotions")
      .select(["action_type as actionType", "state", "evidence", "note"])
      .where("action_type", "=", "create_task")
      .executeTakeFirstOrThrow(),
  );
  expect(trail.state).toBe("aprovada");
  expect(trail.note).toBe("promovido pelo e2e da Fase 0");
  const evidence =
    typeof trail.evidence === "string"
      ? (JSON.parse(trail.evidence) as Record<string, unknown>)
      : (trail.evidence as Record<string, unknown>);
  expect((evidence.acceptance as { humanDecisions: number }).humanDecisions).toBe(30);
});

test("contrato de ação automática: sem aprovação, com origem/agente/execução e um desfazer que funciona de verdade", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId, stamp } = await bootstrapOrg(
    request,
    "contrato",
    "20.444.555/0001-66",
  );
  await login(page, adminEmail);
  const headers = { Authorization: `Bearer ${await accessToken(page)}` };
  const firstDecider = await adminUserId(organizationId, adminEmail);

  // Antes de qualquer promoção, o caminho automático é recusado — ele não é um atalho para
  // contornar a fila de aprovação.
  const beforePromotion = await request.post(`${API}/ai/autonomy/automatic-executions`, {
    headers,
    data: {
      actionType: "create_task",
      agentKey: "qualidade-crm",
      actionArgs: { title: "Tarefa que não deveria existir" },
    },
  });
  expect(beforePromotion.status()).toBe(403);
  expect(await beforePromotion.text()).toContain("promovido");

  const secondDecider = await inviteSecondDecider(request, headers, organizationId, stamp);
  await seedDecisions(organizationId, {
    actionType: "create_task",
    approved: 30,
    rejected: 0,
    pending: 0,
    deciderIds: [firstDecider, secondDecider],
  });
  const promoted = await request.post(`${API}/ai/autonomy/promotions/create_task`, {
    headers,
    data: { state: "aprovada" },
  });
  expect(promoted.ok(), await promoted.text()).toBeTruthy();

  const approvalsBefore = await inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("approval_items")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .where("status", "=", "pendente")
      .executeTakeFirstOrThrow();
    return Number(row.total);
  });

  const title = `Ação automática da Fase 0 ${stamp}`;
  const executed = await request.post(`${API}/ai/autonomy/automatic-executions`, {
    headers,
    data: {
      actionType: "create_task",
      agentKey: "qualidade-crm",
      actionArgs: { title },
    },
  });
  expect(executed.ok(), await executed.text()).toBeTruthy();
  const result = (await executed.json()) as {
    aiRunId: string;
    entityTable: string;
    entityId: string;
    undoLogId: string;
  };

  // 1) A ação aconteceu de verdade.
  const task = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("tasks")
      .select(["id", "title", "origin"])
      .where("id", "=", result.entityId)
      .executeTakeFirst(),
  );
  expect(task?.title).toBe(title);
  expect(task?.origin).toBe("ia");

  // 2) NÃO passou pela fila de aprovação — nenhuma pendência nova.
  const approvalsAfter = await inTenant(organizationId, async (trx) => {
    const row = await trx
      .selectFrom("approval_items")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .where("status", "=", "pendente")
      .executeTakeFirstOrThrow();
    return Number(row.total);
  });
  expect(approvalsAfter).toBe(approvalsBefore);

  // 3) Origem, agente e execução gravados.
  const run = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("ai_runs")
      .select(["agent_key as agentKey", "trigger_type as triggerType", "status", "mode"])
      .where("id", "=", result.aiRunId)
      .executeTakeFirstOrThrow(),
  );
  expect(run.agentKey).toBe("qualidade-crm");
  expect(run.triggerType).toBe("automatico");
  expect(run.mode).toBe("real");
  expect(run.status).toBe("executado");

  // 4) Entrada de desfazer, amarrada à execução e explicitamente SEM aprovação.
  const undoEntry = await inTenant(organizationId, async (trx) =>
    trx
      .selectFrom("ai_action_undo_log")
      .select([
        "id",
        "ai_run_id as aiRunId",
        "approval_id as approvalId",
        "action_type as actionType",
        "entity_id as entityId",
      ])
      .where("id", "=", result.undoLogId)
      .executeTakeFirstOrThrow(),
  );
  expect(undoEntry.aiRunId).toBe(result.aiRunId);
  expect(undoEntry.approvalId).toBeNull();
  expect(undoEntry.actionType).toBe("create_task");
  expect(undoEntry.entityId).toBe(result.entityId);

  // 5) Aparece para o humano como algo que ACONTECEU, com o desfazer ao lado — e o desfazer
  // reverte de verdade, não apenas marca a linha.
  await page.goto("/app/admin/ai/actions");
  const row = page.locator("li,div").filter({ hasText: "Tarefa criada" }).last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Desfazer" }).first().click();

  await expect
    .poll(
      async () =>
        inTenant(organizationId, async (trx) => {
          const found = await trx
            .selectFrom("tasks")
            .select(["id"])
            .where("id", "=", result.entityId)
            .executeTakeFirst();
          return found ? "existe" : "apagada";
        }),
      { message: "a tarefa criada automaticamente não foi apagada pelo desfazer", timeout: 20_000 },
    )
    .toBe("apagada");
});

test("capturas da Fase 0 em 1440, 1024, 768 e 360", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { adminEmail, organizationId } = await bootstrapOrg(
    request,
    "visual",
    "20.555.666/0001-77",
  );
  await login(page, adminEmail);
  const decider = await adminUserId(organizationId, adminEmail);
  await seedDecisions(organizationId, {
    actionType: "create_task",
    approved: 12,
    rejected: 2,
    pending: 7,
    deciderIds: [decider],
  });

  for (const width of [1440, 1024, 768, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/app/admin/ai/autonomy");
    await expect(page.getByText("Aceitação por tipo de ação")).toBeVisible({ timeout: 15_000 });

    /*
     * A checagem que importa, e ela custou uma rodada de prova visual para ficar certa: quem
     * rola nesta tela NÃO é `document.documentElement` — é o `<main>` do AppShell. A primeira
     * versão deste teste media o documento, passava com folga, e a captura mostrava o cartão
     * empurrando o conteúdo de Administração para fora da viewport em 360 e 768, cortando à
     * direita até o cartão N0, que não é desta fase.
     *
     * A causa está no layout compartilhado e está registrada no §5 do doc 20: o container de
     * conteúdo (`mx-auto flex min-w-0 flex-1 flex-col`) não tem largura restrita, e num flex
     * column o `min-w-0` não impede o item de estourar pelo próprio `min-content` — então
     * nenhum `overflow-x-auto` abaixo dele ganha largura de referência para rolar. A resposta
     * desta fase foi não depender de rolagem horizontal (modo estreito abaixo de `md`), e esta
     * asserção é o que impede a regressão.
     */
    const scroller = await page.evaluate(() => {
      const main = document.querySelector("main");
      if (!main) return null;
      return { scrollWidth: main.scrollWidth, clientWidth: main.clientWidth };
    });
    expect(scroller, "<main> do AppShell não encontrado").not.toBeNull();
    expect(
      scroller!.scrollWidth - scroller!.clientWidth,
      `conteúdo de Administração transborda em ${width}px`,
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `overflow horizontal do documento em ${width}px`,
    ).toBeLessThanOrEqual(1);

    await page.screenshot({
      path: `test-results/autonomia-fase0-autonomy-${width}.png`,
      fullPage: true,
    });
  }
});
