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
 * CMCRM-051 (QA E2E 08/11/2026): só havia `dry_run` (nunca chama o provedor) e `real` (chama de
 * verdade E enfileira aprovação real se o modelo propuser uma ação) — quem clicava "Testar"
 * exercitava o julgamento do modelo sem pagar nada, ou pagava e virava uma aprovação pendente
 * real. `teste_real` fecha a lacuna: chama o provedor de verdade (como `real`), mas nunca
 * enfileira aprovação nem efeito (como `dry_run`), mesmo quando o modelo propõe uma ação.
 *
 * `runAiAgentActivity` conecta de verdade no banco de teste efêmero (mesmo padrão de
 * `expire-stuck-ai-runs.spec.ts`); só o `fetch` para o ai-proxy do CMSaaS é stubado, com o
 * mesmo contrato agnóstico de `ai-runtime-fase2.spec.ts` (`{success, text, tool_calls,
 * input_tokens, output_tokens, billed_cost_usd}`).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda dos demais specs de infra/temporal).",
  );
}

// Bootstrap de `resolveCmsaasApiKey` (packages/db/src/cmsaas-credential.ts): sem linha em
// `platform_cmsaas_credential`, cai para esta env var — mesmo literal de teste de
// `ai-runtime-fase2.spec.ts` ("chave-de-teste"), nunca uma credencial real.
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

async function seedOrg(): Promise<string> {
  const orgId = randomUUID();
  const slug = `teste-real-mode-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: "Teste modo teste_real (CMCRM-051)", slug })
    .execute();
  createdOrgIds.push(orgId);
  return orgId;
}

async function seedRun(orgId: string): Promise<string> {
  const row = await migratorDb
    .insertInto("ai_runs")
    .values({
      organization_id: orgId,
      agent_key: "gestor-comercial",
      trigger_type: "teste-admin",
      mode: "teste_real",
      status: "em_execucao",
    })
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
    mode: "teste_real",
    requestedByUserEmail: "vendedor@exemplo.com",
    prompt: null,
  };
}

/**
 * Resposta real de `/api/ai-proxy/generate-text` em que o modelo propõe de primeira uma ação
 * real (`propose_suggestion` com `actionType: 'mark_opportunity_at_risk'`, o único que
 * `gestor-comercial` tem permissão de propor, `agent-catalog.ts`) — sem precisar explorar
 * nenhuma tool de leitura antes, mesmo padrão de `noActionToolCalls` em `ai-runtime-fase2.spec.ts`.
 */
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
  return migratorDb.selectFrom("ai_runs").select(["status", "cost_usd as costUsd"]).where("id", "=", runId).executeTakeFirstOrThrow();
}

describe("runAiAgentActivity — modo teste_real (CMCRM-051)", () => {
  it("chama o modelo de verdade (custo > 0) mas NUNCA cria aprovação, mesmo quando o modelo propõe uma ação real", async () => {
    const orgId = await seedOrg();
    const runId = await seedRun(orgId);
    const fetchMock = vi.fn(async () => proxyProposeResponse());
    vi.stubGlobal("fetch", comTeto(fetchMock));

    const result = await runAiAgentActivity(baseInput(orgId, runId));

    // Prova que o provedor foi chamado de verdade — diferente de `dry_run`, que nunca chega a fazer isto.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("concluido");
    const run = await readRun(runId);
    expect(run.status).toBe("concluido");
    expect(Number(run.costUsd)).toBeGreaterThan(0);
    // O ponto central de CMCRM-051: o modelo propôs uma ação real e, ainda assim, nenhuma
    // aprovação foi enfileirada — reverter o gate de `activities.ts` (voltar a checar só
    // `dry_run`) faz esta contagem virar 1 e `result.status` virar 'aguardando_aprovacao'.
    expect(await countApprovals(orgId)).toBe(0);
  });
});
