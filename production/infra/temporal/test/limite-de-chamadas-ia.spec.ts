import { randomUUID } from "node:crypto";
import { comTeto } from "../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockActivityEnvironment } from "@temporalio/testing";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { embedDocumentChunksActivity, runAiAgentActivity } from "../src/activities.js";

/**
 * Limite de chamadas de IA por execução (DIRETOR, 26/12/2026): 10, contando as repetições.
 * Banco de teste de verdade; só o `fetch` para o ai-proxy é de mentira (nenhuma IA é chamada).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.CMSAAS_INSTALLATION_API_KEY ??= "chave-de-teste";

let migratorDb: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  while (orgs.length > 0)
    await migratorDb.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
});
afterAll(async () => {
  await migratorDb.destroy();
});

async function seedOrg(): Promise<string> {
  const id = randomUUID();
  await migratorDb
    .insertInto("organizations")
    .values({ id, name: "Teste limite de IA", slug: `limite-ia-${id.slice(0, 8)}` })
    .execute();
  orgs.push(id);
  return id;
}

async function seedRun(organizationId: string): Promise<string> {
  const row = await migratorDb
    .insertInto("ai_runs")
    .values({
      organization_id: organizationId,
      agent_key: "gestor-comercial",
      trigger_type: "teste-admin",
      mode: "teste_real",
      status: "em_execucao",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

/** Cada execução do workflow tem o seu contador; `attempt` é a repetição da Activity. */
function ambiente(execucao: string, attempt = 1): MockActivityEnvironment {
  return new MockActivityEnvironment({
    attempt,
    workflowExecution: { workflowId: "teste-limite", runId: execucao },
  });
}

function rodar(organizationId: string, runId: string, execucao: string, attempt = 1) {
  return ambiente(execucao, attempt).run(() =>
    runAiAgentActivity({
      runId,
      organizationId,
      agentKey: "gestor-comercial",
      targetType: null,
      targetId: null,
      mode: "teste_real",
      requestedByUserEmail: "vendedor@exemplo.com",
      prompt: null,
    }),
  );
}

/** `falha(n)` diz se a n-ésima ida ao proxy volta 429 (o produto repete). */
function proxy(falha: (n: number) => boolean) {
  let n = 0;
  let textos = 0;
  const fetchMock = vi.fn(async () => {
    n += 1;
    const ruim = falha(n);
    if (!ruim) textos += 1;
    const corpo = ruim
      ? {
          success: false,
          code: "rate_limited",
          message: "rate limit",
          provider_http_status: 429,
          provider_retry_after: "0",
        }
      : {
          success: true,
          text: `Parte ${textos} da análise.`,
          tool_calls: [{ id: `c${n}`, name: "ferramenta_inexistente", arguments: {} }],
          input_tokens: 10,
          output_tokens: 5,
          billed_cost_usd: 0.0001,
        };
    return new Response(JSON.stringify(corpo), {
      status: ruim ? 502 : 200,
      headers: { "content-type": "application/json" },
    });
  });
  // Pelo contrato do CMSaaS, falha sem resposta do provedor aparece como não cobrada.
  vi.stubGlobal("fetch", comTeto(fetchMock, { desfecho: () => ({ outcome: "not_charged" }) }));
  return fetchMock;
}

async function ler(runId: string) {
  const r = await migratorDb
    .selectFrom("ai_runs")
    .select(["status", "output", "error_message as erro"])
    .where("id", "=", runId)
    .executeTakeFirstOrThrow();
  return { ...r, resumo: String((r.output as { summary?: string } | null)?.summary ?? "") };
}

describe("limite de 10 chamadas de IA por execução", () => {
  it("8 chamadas passam, sem aviso de limite", async () => {
    const org = await seedOrg();
    const run = await seedRun(org);
    const fetchMock = proxy(() => false);
    await rodar(org, run, randomUUID());
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect((await ler(run)).resumo).not.toContain("limite de 10 chamadas");
  });

  it("a 11ª não sai: para em 10 contando as repetições, guarda o parcial e avisa", async () => {
    const org = await seedOrg();
    const run = await seedRun(org);
    const fetchMock = proxy((n) => n % 2 === 1);
    await expect(rodar(org, run, randomUUID())).resolves.toEqual({ status: "truncado" });
    expect(fetchMock).toHaveBeenCalledTimes(10);
    const r = await ler(run);
    expect(r.status).toBe("truncado");
    expect(r.erro).toContain("limite de 10 chamadas de IA");
    expect(r.resumo).toContain("limite de 10 chamadas de IA");
    expect(r.resumo).toContain("Parte 1 da análise.");
    expect(r.resumo).toContain("Parte 5 da análise.");
  });

  it("a repetição da Activity soma no mesmo contador e não apaga o parcial", async () => {
    const org = await seedOrg();
    const run = await seedRun(org);
    const execucao = randomUUID();
    // 6 respostas boas e 3 recusas: 9 idas, a tentativa falha e o Temporal repete.
    const fetchMock = proxy((n) => n > 6);
    await expect(rodar(org, run, execucao, 1)).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(9);
    await expect(rodar(org, run, execucao, 2)).resolves.toEqual({ status: "truncado" });
    expect(fetchMock).toHaveBeenCalledTimes(10);
    const r = await ler(run);
    expect(r.resumo).toContain("limite de 10 chamadas de IA");
    expect(r.resumo).toContain("Parte 6 da análise.");

    // Outra execução começa do zero.
    const outra = await seedRun(org);
    const novo = proxy(() => false);
    await rodar(org, outra, randomUUID());
    expect(novo).toHaveBeenCalledTimes(8);
  });

  it("documento grande: para no 10º lote, grava o que já gerou e devolve o aviso", async () => {
    const org = await seedOrg();
    const doc = await migratorDb
      .insertInto("documents")
      .values({
        organization_id: org,
        file_name: "grande.pdf",
        declared_mime_type: "application/pdf",
        size_bytes: 1,
        storage_key: `teste/${randomUUID()}`,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const vetor = Array.from({ length: 1536 }, () => 0);
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const { texts } = JSON.parse(String(init.body)) as { texts: string[] };
      return new Response(
        JSON.stringify({
          success: true,
          vectors: texts.map(() => vetor),
          input_tokens: 1,
          billed_cost_usd: 0,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", comTeto(fetchMock));
    const chunks = Array.from({ length: 5001 }, (_, index) => ({
      index,
      page: 1,
      startOffset: 0,
      endOffset: 1,
      text: "x",
    }));
    await expect(
      ambiente(randomUUID()).run(() =>
        embedDocumentChunksActivity({ chunks, organizationId: org, documentId: doc.id }),
      ),
    ).rejects.toThrow(/limite de 10 chamadas de IA/);
    expect(fetchMock).toHaveBeenCalledTimes(10);
    const gravados = await migratorDb
      .selectFrom("document_chunks")
      .select((eb) => eb.fn.countAll().as("n"))
      .where("document_id", "=", doc.id)
      .executeTakeFirstOrThrow();
    expect(Number(gravados.n)).toBe(5000);
  }, 240_000);
});
