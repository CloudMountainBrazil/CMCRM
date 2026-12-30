import { randomUUID } from "node:crypto";
import { comTeto } from "../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { runAiAgentActivity, type RunAiAgentActivityInput } from "../src/activities.js";

/**
 * CMCRM-052 (QA E2E 08/11/2026): `baselineAutonomy: 'automatico_informativo'` (doc 01 §11.2,
 * `agent-catalog.ts`) diz que o agente só informa — nunca propõe algo que peça decisão humana.
 * Nada verificava isso: toda execução que terminava em `outcome.status === 'proposto'` virava
 * uma aprovação pendente REAL, mesmo vinda de um agente informativo (`gestor-comercial`, o
 * único `canProposeAction: true` com este baseline). Agora a execução informativa fecha como
 * entregue (sem fila) e notifica os administradores pelo mesmo canal de 'aprovacao_pendente'.
 *
 * Mesmo padrão de `ai-run-teste-real-mode.spec.ts`: `runAiAgentActivity` contra o Postgres de
 * teste real, só o `fetch` do ai-proxy é stubado.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda dos demais specs de infra/temporal).",
  );
}

process.env.CMSAAS_INSTALLATION_API_KEY ??= "chave-de-teste";

let migratorDb: Kysely<Database>;
const createdOrgIds: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  while (createdOrgIds.length > 0) {
    const id = createdOrgIds.pop()!;
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  }
});

afterAll(async () => {
  await migratorDb.destroy();
});

async function seedOrgComAdmin(): Promise<{ orgId: string; adminId: string }> {
  const orgId = randomUUID();
  const slug = `automatico-informativo-${orgId.slice(0, 8)}`;
  await migratorDb.insertInto("organizations").values({ id: orgId, name: "Teste automatico_informativo (CMCRM-052)", slug }).execute();
  createdOrgIds.push(orgId);
  const admin = await migratorDb
    .insertInto("users")
    .values({ organization_id: orgId, email: `admin@${slug}.test`, name: "Admin de teste", role: "org_admin" })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return { orgId, adminId: admin.id };
}

async function seedRun(orgId: string): Promise<string> {
  const row = await migratorDb
    .insertInto("ai_runs")
    .values({ organization_id: orgId, agent_key: "gestor-comercial", trigger_type: "manual", mode: "real", status: "em_execucao" })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

function baseInput(orgId: string, runId: string): RunAiAgentActivityInput {
  return {
    runId,
    organizationId: orgId,
    agentKey: "gestor-comercial",
    targetType: null,
    targetId: null,
    mode: "real",
    requestedByUserEmail: "vendedor@exemplo.com",
    prompt: null,
  };
}

/** Mesma resposta de `ai-run-teste-real-mode.spec.ts`: o modelo propõe `mark_opportunity_at_risk` de primeira. */
function proxyProposeResponse(): Response {
  return new Response(
    JSON.stringify({
      success: true,
      text: "",
      tool_calls: [
        {
          id: "call_1",
          name: "propose_suggestion",
          arguments: {
            summary: "Oportunidade concentra a maior parte do pipeline aberto",
            evidence: "topConcentration.shareOfPipeline = 0.62",
            confidence: 0.8,
            actionType: "mark_opportunity_at_risk",
            actionArgs: {
              reason: "62% do pipeline aberto numa única oportunidade",
              opportunityId: "33333333-3333-3333-3333-333333333333",
            },
          },
        },
      ],
      input_tokens: 500,
      output_tokens: 80,
      billed_cost_usd: 0.002,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

async function countApprovals(orgId: string): Promise<number> {
  const rows = await migratorDb.selectFrom("approvals").select(["id"]).where("organization_id", "=", orgId).execute();
  return rows.length;
}

async function readRun(runId: string) {
  return migratorDb.selectFrom("ai_runs").select(["status"]).where("id", "=", runId).executeTakeFirstOrThrow();
}

async function readNotifications(orgId: string, userId: string) {
  return migratorDb
    .selectFrom("notifications")
    .select(["kind", "title"])
    .where("organization_id", "=", orgId)
    .where("user_id", "=", userId)
    .execute();
}

describe("runAiAgentActivity — baseline 'automatico_informativo' nunca enfileira aprovação (CMCRM-052)", () => {
  it("gestor-comercial em modo 'real' propõe uma ação real, mas a execução fecha como 'concluido', SEM aprovação — e notifica o admin", async () => {
    const { orgId, adminId } = await seedOrgComAdmin();
    const runId = await seedRun(orgId);
    vi.stubGlobal("fetch", comTeto(vi.fn(async () => proxyProposeResponse())));

    const result = await runAiAgentActivity(baseInput(orgId, runId));

    expect(result.status).toBe("concluido");
    const run = await readRun(runId);
    expect(run.status).toBe("concluido");
    // O ponto central de CMCRM-052: reverter a checagem de `autonomyLevel` em `activities.ts`
    // faz este agente, mesmo informativo, criar uma aprovação pendente real — esta contagem
    // viraria 1 e `result.status` viraria 'aguardando_aprovacao'.
    expect(await countApprovals(orgId)).toBe(0);

    const notifications = await readNotifications(orgId, adminId);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].kind).toBe("observacao_ia");
    expect(notifications[0].title).toMatch(/pipeline aberto/);
  });
});
