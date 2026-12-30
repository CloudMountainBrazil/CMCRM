import { randomUUID } from "node:crypto";
import { comTeto } from "../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockActivityEnvironment } from "@temporalio/testing";
import { createDb, createPool, reservadorDeSaldoDeIa, type Database } from "db";
import type { Kysely } from "kysely";
import {
  callCmsaasAiProxyTest,
  embedDocumentChunksActivity,
  runAiAgentActivity,
} from "../src/activities.js";

/** R2-13/R2-08 no segundo plano. O CMSaaS é SUBSTITUÍDO; prova com o real PENDENTE. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.CMSAAS_INSTALLATION_API_KEY ??= "chave-de-teste";

let db: Kysely<Database>;
let app: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  db = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  while (orgs.length > 0)
    await db.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
});
afterAll(async () => {
  await db.destroy();
  await app.destroy();
});

async function org(limite: number, ligada = true): Promise<string> {
  const id = randomUUID();
  await db
    .insertInto("organizations")
    .values({
      id,
      name: "Reserva de IA",
      slug: `reserva-ia-${id.slice(0, 8)}`,
      ai_monthly_budget_usd: String(limite),
      ai_enabled: ligada,
    })
    .execute();
  orgs.push(id);
  return id;
}
const fetchOk = () => {
  const f = vi.fn(
    async () =>
      new Response(JSON.stringify({ success: true, text: "ok", billed_cost_usd: 0.01 }), {
        status: 200,
      }),
  );
  vi.stubGlobal("fetch", comTeto(f));
  return f;
};

describe("IA em segundo plano: mesma reserva da API", () => {
  it("reserva aberta pela API barra o agente; nada sai", async () => {
    const id = await org(0.5);
    const daApi = await reservadorDeSaldoDeIa(app, id)({
      taskType: "sistema:ficha-presales",
      chave: randomUUID(),
      tetoUsd: 0.5,
      quoteId: "aiq_teste",
      ptax: 5,
    });
    expect("recusa" in daApi).toBe(false);
    const run = await db
      .insertInto("ai_runs")
      .values({
        organization_id: id,
        agent_key: "gestor-comercial",
        trigger_type: "agendado",
        mode: "teste_real",
        status: "em_execucao",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const f = fetchOk();
    const r = await new MockActivityEnvironment().run(() =>
      runAiAgentActivity({
        runId: run.id,
        organizationId: id,
        agentKey: "gestor-comercial",
        targetType: null,
        targetId: null,
        mode: "teste_real",
        requestedByUserEmail: "vendedor@exemplo.com",
        prompt: null,
      }),
    );
    expect(r).toEqual({ status: "orcamento_excedido" });
    expect(f).not.toHaveBeenCalled();
  });

  it("queda após o envio: a repetição da Activity não envia de novo", async () => {
    const id = await org(5);
    const f = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", comTeto(f));
    const rodar = (attempt: number) =>
      new MockActivityEnvironment({
        attempt,
        activityId: "1",
        workflowExecution: { workflowId: "indexa", runId: id },
      }).run(() =>
        embedDocumentChunksActivity({
          organizationId: id,
          documentId: randomUUID(),
          idempotencyKey: "chave-da-indexacao",
          chunks: [{ text: "trecho", chunkIndex: 0, page: 1, startOffset: 0, endOffset: 6 }],
        }),
      );
    await expect(rodar(1)).rejects.toThrow();
    await expect(rodar(2)).rejects.toThrow(/sem confirmação/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("Testar a IA sem organização, desligada ou sem saldo: nada sai", async () => {
    const f = fetchOk();
    const desligada = await org(5, false);
    const semSaldo = await org(0);
    for (const organizationId of [undefined, desligada, semSaldo]) {
      const r = await callCmsaasAiProxyTest({
        ...(organizationId ? { organizationId } : {}),
        taskType: "analise-ia",
        prompt: "oi",
      });
      expect(r.ok).toBe(false);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("Testar a IA com saldo: sai uma vez, sem provider/model, e conta no saldo", async () => {
    const id = await org(5);
    const f = fetchOk();
    await callCmsaasAiProxyTest({ organizationId: id, taskType: "analise-ia", prompt: "oi" });
    expect(f).toHaveBeenCalledTimes(1);
    const corpo = JSON.parse(
      (f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    ) as Record<string, unknown>;
    expect(Object.keys(corpo).sort()).toEqual(["prompt", "task_type", "trigger_type"]);
    const o = await db
      .selectFrom("organizations")
      .select("ai_current_month_usage_usd as u")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(Number(o.u)).toBeCloseTo(0.01, 6);
  });
});
