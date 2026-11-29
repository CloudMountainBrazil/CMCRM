import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { expireStuckAiRunsActivity } from "../src/activities.js";

/**
 * CMCRM-008 (QA E2E 08/11/2026): `ai_runs` nasce 'em_execucao' e só fecha quando o worker do
 * Temporal escreve de volta — morte do worker no meio (container reciclado, OOM, incidente)
 * deixa a linha presa para sempre, porque nada reconciliava contra o status real do workflow
 * (2 execuções reais de `inteligencia-conta` presas desde 24/09/2026, achado original).
 *
 * `expireStuckAiRunsActivity` conecta de verdade no banco de teste efêmero (porta 5546, mesmo
 * padrão de `daily-digest-sweep.spec.ts`) e recebe o lado do Temporal por INJEÇÃO
 * (`describeWorkflow`) — não precisa de servidor Temporal nenhum para provar a decisão real:
 * fechar ou não fechar, e com qual motivo.
 *
 * A varredura é cross-tenant por desenho (lê `ai_runs` de TODAS as organizações antes de
 * decidir) — o stub de cada teste devolve `RUNNING` para qualquer `runId` que não seja seu,
 * de propósito, para nunca fechar uma linha de outro teste que esteja rodando no mesmo banco
 * compartilhado.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda de apps/api/test/setup.ts).",
  );
}

let migratorDb: Kysely<Database>;
const createdOrgIds: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  while (createdOrgIds.length > 0) {
    const id = createdOrgIds.pop()!;
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  }
});

afterAll(async () => {
  await migratorDb.destroy();
});

async function seedOrg(namePrefix: string): Promise<string> {
  const orgId = randomUUID();
  const slug = `${namePrefix}-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${namePrefix} (teste CMCRM-008)`, slug })
    .execute();
  createdOrgIds.push(orgId);
  return orgId;
}

const EXPIRATION_WINDOW_MS = 30 * 60_000;

async function seedStuckRun(orgId: string, agedMs: number): Promise<string> {
  const row = await migratorDb
    .insertInto("ai_runs")
    .values({
      organization_id: orgId,
      agent_key: "inteligencia-conta",
      trigger_type: "manual",
      mode: "real",
      status: "em_execucao",
      started_at: new Date(Date.now() - agedMs).toISOString(),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

async function readRun(runId: string) {
  return migratorDb
    .selectFrom("ai_runs")
    .select(["status", "error_message as errorMessage", "finished_at as finishedAt"])
    .where("id", "=", runId)
    .executeTakeFirstOrThrow();
}

/** Nunca fecha uma linha de outro teste rodando no mesmo banco compartilhado. */
function describeOnly(
  known: Record<string, { status: string } | null>,
): (runId: string) => Promise<{ status: string } | null> {
  return async (runId: string) => (runId in known ? known[runId] : { status: "RUNNING" });
}

describe("expireStuckAiRunsActivity (CMCRM-008)", () => {
  it("run presa com workflow encerrado no Temporal → fecha como 'falha' com motivo, nunca 'concluido'", async () => {
    const orgId = await seedOrg("expire-ai-run-terminado");
    const runId = await seedStuckRun(orgId, EXPIRATION_WINDOW_MS + 60_000);

    const result = await expireStuckAiRunsActivity({
      describeWorkflow: describeOnly({ [runId]: { status: "COMPLETED" } }),
    });

    expect(result.expired).toBeGreaterThanOrEqual(1);
    const run = await readRun(runId);
    expect(run.status).toBe("falha");
    expect(run.status).not.toBe("concluido");
    expect(run.errorMessage).toMatch(/COMPLETED/);
    expect(run.finishedAt).not.toBeNull();
  });

  it("run presa SEM workflow encontrado no Temporal → fecha como 'falha' com motivo", async () => {
    const orgId = await seedOrg("expire-ai-run-nao-encontrado");
    const runId = await seedStuckRun(orgId, EXPIRATION_WINDOW_MS + 60_000);

    await expireStuckAiRunsActivity({ describeWorkflow: describeOnly({ [runId]: null }) });

    const run = await readRun(runId);
    expect(run.status).toBe("falha");
    expect(run.errorMessage).toMatch(/não encontrado/);
  });

  it("run presa com workflow AINDA 'RUNNING' de verdade → não fecha (não é lixo, é só lento)", async () => {
    const orgId = await seedOrg("expire-ai-run-ainda-rodando");
    const runId = await seedStuckRun(orgId, EXPIRATION_WINDOW_MS + 60_000);

    const result = await expireStuckAiRunsActivity({
      describeWorkflow: describeOnly({ [runId]: { status: "RUNNING" } }),
    });

    expect(result.skippedStillRunning).toBeGreaterThanOrEqual(1);
    const run = await readRun(runId);
    expect(run.status).toBe("em_execucao");
    expect(run.finishedAt).toBeNull();
  });

  it("run recente (dentro da janela) nunca é consultada no Temporal nem fechada", async () => {
    const orgId = await seedOrg("expire-ai-run-recente");
    const runId = await seedStuckRun(orgId, 60_000);

    let consultada = false;
    await expireStuckAiRunsActivity({
      describeWorkflow: async (checkedRunId) => {
        if (checkedRunId === runId) consultada = true;
        return { status: "RUNNING" };
      },
    });

    expect(consultada).toBe(false);
    const run = await readRun(runId);
    expect(run.status).toBe("em_execucao");
  });
});
