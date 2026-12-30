import { randomBytes } from "node:crypto";
import { comTeto } from "../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import { assinarUsageBatch } from "integrations-security";
import type { Kysely } from "kysely";

/**
 * Worker depois de o modo offline ser desligado (22/12/2026): o heartbeat não pede envelope, e
 * `runIacacheUsageBatch` ainda presta contas do que ficou no outbox. Postgres de TESTE; só as
 * chamadas de rede ao CMSaaS são simuladas.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
config({ path: path.resolve(here, "../.env"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.CMSAAS_INSTALLATION_API_KEY = "chave-cmsaas-de-teste";
process.env.CMSAAS_BASE_URL = "https://cmsaas.teste.invalid";
process.env.PRESALES_BASE_URL ??= "https://presales-dev-01.fake-tailnet.ts.net";

const INST = "33333333-3333-4333-8333-333333333333";

const submitHeartbeatMock = vi.fn();
vi.mock("../src/platform/cmsaas-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/platform/cmsaas-client.js")>();
  return { ...original, submitHeartbeat: (...a: unknown[]) => submitHeartbeatMock(...a) };
});
const { runCmsaasHeartbeat, runIacacheUsageBatch } = await import("../src/activities.js");

let db: Kysely<Database>;
let admin: Kysely<Database>;

// Os specs que apagam/escrevem a linha singleton de `platform_installation_status` rodam em
// paralelo entre arquivos e se atropelam; este lock de sessão (mesma chave nos dois) os serializa.
const LOCK_INSTALACAO = 7144001;
let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>> | undefined;
async function travarInstalacao(url: string) {
  conexaoDoLock = await createPool(url, 1).connect();
  await conexaoDoLock.query("select pg_advisory_lock($1)", [LOCK_INSTALACAO]);
}
async function soltarInstalacao() {
  await conexaoDoLock?.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
  conexaoDoLock?.release();
}

async function limpar() {
  await admin.deleteFrom("ai_offline_outbox").execute();
  await admin.deleteFrom("platform_iacache").execute();
  await admin.deleteFrom("platform_installation_status").where("id", "=", "singleton").execute();
}

beforeAll(async () => {
  await travarInstalacao(process.env.MIGRATOR_DATABASE_URL!);
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  admin = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  await limpar();
});
afterEach(async () => {
  submitHeartbeatMock.mockReset();
  vi.unstubAllGlobals();
  await limpar();
});
afterAll(async () => {
  await soltarInstalacao();
  await db.destroy();
  await admin.destroy();
});

const base = { installation_id: INST, last_heartbeat_ok: true };
/** Linha que o modo offline deixou no outbox antes de ser desligado. */
const semear = (i: number) =>
  admin
    .insertInto("ai_offline_outbox")
    .values({
      item_id: `off:00000000-0000-4000-8000-00000000000${i}`,
      occurred_at: new Date(Date.UTC(2026, 11, 5, 9, i)).toISOString(),
      offline_config_version: 1,
      task_type: "briefing",
      provider: "openai",
      model: "m",
      estimated_billed_usd: "0.25",
    })
    .execute();

describe("heartbeat com o modo offline desligado", () => {
  it("não manda chave pública nem versão, e ignora um offline_config que o CMSaaS ainda envie", async () => {
    await admin.insertInto("platform_installation_status").values({ ...base, id: "singleton" } as never).execute();
    let corpo: Record<string, unknown> = {};
    submitHeartbeatMock.mockImplementationOnce(async (_o: unknown, body: Record<string, unknown>) => {
      corpo = body;
      return { status: 200, data: { success: true, offline_config: { type: "cmsaas.offline_config" }, offline_config_signature: "AA==" } };
    });
    expect((await runCmsaasHeartbeat()).httpStatus).toBe(200);
    expect(corpo).not.toHaveProperty("iacache_public_key");
    expect(corpo).not.toHaveProperty("applied_offline_config_version");
    expect(await admin.selectFrom("platform_iacache").selectAll().execute()).toEqual([]);
  });
});

describe("runIacacheUsageBatch", () => {
  it("não envia sem heartbeat bem-sucedido", async () => {
    await admin.insertInto("platform_installation_status").values({ id: "singleton", installation_id: INST, last_heartbeat_ok: false } as never).execute();
    await semear(1);
    const f = vi.fn();
    vi.stubGlobal("fetch", comTeto(f));
    expect(await runIacacheUsageBatch()).toMatchObject({ parou: "sem_heartbeat_ok" });
    expect(f).not.toHaveBeenCalled();
  });
  it("envia assinado, apaga aceito e deixa o recusado morto; sem loop de reenvio", async () => {
    await admin.insertInto("platform_installation_status").values({ ...base, id: "singleton" } as never).execute();
    await semear(1);
    await semear(2);
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      const corpo = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ success: true, batch_id: corpo.batch_id, duplicate: false, accepted: 1, duplicates: 0, rejected: [{ item_id: corpo.items[1].item_id, reason: "unpriceable" }], billed_cost_usd: 0.1 }), { status: 200 });
    });
    vi.stubGlobal("fetch", comTeto(f));
    const r = await runIacacheUsageBatch();
    expect(r).toMatchObject({ enviados: 2, apagados: 1, mortos: 1 });
    const [url, init] = f.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://cmsaas.teste.invalid/api/ai-proxy/usage-batch");
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe("Bearer chave-cmsaas-de-teste");
    expect(h["X-Usage-Signature"]).toBe(assinarUsageBatch("chave-cmsaas-de-teste", INST, init.body as string));
    const sobra = await admin.selectFrom("ai_offline_outbox").select(["state", "dead_reason"]).execute();
    expect(sobra).toEqual([{ state: "dead", dead_reason: "unpriceable" }]);
    f.mockClear();
    expect(await runIacacheUsageBatch()).toMatchObject({ parou: "vazio" });
    expect(f).not.toHaveBeenCalled();
  });
  it("CMSaaS fora: o lote fica congelado e volta idêntico no ciclo seguinte", async () => {
    await admin.insertInto("platform_installation_status").values({ ...base, id: "singleton" } as never).execute();
    await semear(1);
    const corpos: Array<{ batch_id: string }> = [];
    vi.stubGlobal("fetch", comTeto(vi.fn(async (_u: string, init: RequestInit) => { corpos.push(JSON.parse(init.body as string)); return new Response("{}", { status: 503 }); })));
    expect(await runIacacheUsageBatch()).toMatchObject({ parou: "falha_de_envio", enviados: 0 });
    expect(await runIacacheUsageBatch()).toMatchObject({ parou: "falha_de_envio" });
    expect(corpos[1]!.batch_id).toBe(corpos[0]!.batch_id);
    expect(await admin.selectFrom("ai_offline_outbox").select("attempts").executeTakeFirstOrThrow()).toEqual({ attempts: 2 });
  });
});
