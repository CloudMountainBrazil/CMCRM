import { createCipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, sign as edSign } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, garantirParIacache, lerConfigOfflineAtiva, registrarUsoOffline, type Database } from "db";
import { assinarUsageBatch, canonicalJsonDeep } from "integrations-security";
import type { Kysely } from "kysely";

/**
 * IAcache (D17, C2+C3) no worker: (1) o heartbeat leva `iacache_public_key` e aplica o
 * `offline_config` da resposta; 403 revoga; (2) `runIacacheUsageBatch` envia o outbox com
 * `X-Usage-Signature` e trata duplicate/accepted/rejected. Postgres de TESTE de verdade; só as
 * duas chamadas de rede ao CMSaaS são simuladas, e o emissor do envelope é a fixture do formato.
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
const diaria = generateKeyPairSync("ed25519");
const diariaSpki = diaria.publicKey.export({ type: "spki", format: "der" }).toString("base64");

const submitHeartbeatMock = vi.fn();
vi.mock("../src/platform/cmsaas-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/platform/cmsaas-client.js")>();
  return {
    ...original,
    submitHeartbeat: (...a: unknown[]) => submitHeartbeatMock(...a),
    chavePublicaDoKid: (kid: string) => (kid === "k1" ? diariaSpki : null),
    // Só a licença `suspended` com esta assinatura é "do CMSaaS" (a verificação real é provada em license-keyset.spec).
    verifyLicenseSignature: (_p: unknown, sig: string) => sig === "ASSINATURA-DO-CMSAAS",
  };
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

function emitir(pub: string, version: number) {
  const eph = generateKeyPairSync("x25519");
  const epk = eph.publicKey.export({ type: "spki", format: "der" });
  const inst = Buffer.from(pub, "base64");
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: createPublicKey({ key: inst, format: "der", type: "spki" }) });
  const K = Buffer.from(hkdfSync("sha256", shared, Buffer.concat([epk.subarray(12), inst.subarray(12)]), `cmsaas/offline-config/v1|${INST}|${version}`, 32));
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", K, nonce, { authTagLength: 16 });
  c.setAAD(Buffer.from(`${INST}|k1|${version}`));
  const claro = {
    provider: "anthropic", model: "claude-x", base_url: "https://api.anthropic.com", api_key: "sk-ant-teste-nao-real", task_models: [],
    monthly_budget_billed_usd: 20, cycle_start: "2026-12-01T00:00:00Z", cycle_end: "2027-01-01T00:00:00Z", cycle_billed_at_issue_usd: 1,
    prices_billed_per_1m: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  };
  const ct = Buffer.concat([c.update(JSON.stringify(claro)), c.final(), c.getAuthTag()]);
  const agora = Date.now();
  const envelope = {
    type: "cmsaas.offline_config", schema_version: 1, installation_id: INST, kid: "k1", version, status: "active",
    issued_at: new Date(agora - 60_000).toISOString(), expires_at: new Date(agora + 70 * 3600_000).toISOString(),
    recipient_fpr: createHash("sha256").update(inst).digest("hex"), epk: epk.toString("base64"), nonce: nonce.toString("base64"), ciphertext: ct.toString("base64"),
  };
  return { offline_config: envelope, offline_config_signature: edSign(null, Buffer.from(canonicalJsonDeep(envelope)), diaria.privateKey).toString("base64") };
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
const uso = (i: number) => ({
  itemId: `off:00000000-0000-4000-8000-00000000000${i}`, occurredAt: new Date(Date.UTC(2026, 11, 5, 9, i)).toISOString(), offlineConfigVersion: 1, taskType: "briefing",
  provider: "openai", model: "m", inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 5, status: "ok",
  actorRef: null, agentKey: "sistema:briefing-reuniao", triggerType: "automation", estimatedBilledUsd: 0.25,
});

describe("heartbeat: iacache_public_key e offline_config", () => {
  it("manda a pública e a versão aplicada; aplica o envelope da resposta; o 403 seguinte revoga", async () => {
    await admin.insertInto("platform_installation_status").values({ ...base, id: "singleton" } as never).execute();
    let publica = "";
    submitHeartbeatMock.mockImplementationOnce(async (_o: unknown, body: Record<string, unknown>) => {
      publica = String(body.iacache_public_key);
      expect(body.applied_offline_config_version).toBe(0);
      return { status: 200, data: { success: true, ...emitir(publica, 1) } };
    });
    await runCmsaasHeartbeat();
    expect(publica.length).toBeGreaterThan(40);
    const ativa = await lerConfigOfflineAtiva(db);
    expect(ativa?.version).toBe(1);
    expect(ativa?.config.api_key).toBe("sk-ant-teste-nao-real");

    submitHeartbeatMock.mockImplementationOnce(async (_o: unknown, body: Record<string, unknown>) => {
      expect(body.applied_offline_config_version).toBe(1);
      expect(body.iacache_public_key).toBe(publica);
      return { status: 403, data: { success: false, license: { status: "suspended" }, signature: "ASSINATURA-DO-CMSAAS" } };
    });
    await runCmsaasHeartbeat();
    expect(await lerConfigOfflineAtiva(db)).toBeNull();
  });
  it("403 de proxy/WAF (sem licença suspensa assinada pelo CMSaaS) NÃO apaga a config offline", async () => {
    await admin.insertInto("platform_installation_status").values({ ...base, id: "singleton" } as never).execute();
    let publica = "";
    submitHeartbeatMock.mockImplementationOnce(async (_o: unknown, body: Record<string, unknown>) => {
      publica = String(body.iacache_public_key);
      return { status: 200, data: { success: true, ...emitir(publica, 1) } };
    });
    await runCmsaasHeartbeat();
    expect((await lerConfigOfflineAtiva(db))?.version).toBe(1);
    for (const data of [
      { success: false, message: "Forbidden by WAF" },
      { success: false, license: { status: "suspended" }, signature: "assinatura-forjada" },
      { success: false, license: { status: "active" }, signature: "ASSINATURA-DO-CMSAAS" },
    ]) {
      submitHeartbeatMock.mockImplementationOnce(async () => ({ status: 403, data }));
      await runCmsaasHeartbeat();
      expect((await lerConfigOfflineAtiva(db))?.version).toBe(1);
    }
  });
  it("envelope inválido não derruba o heartbeat nem ativa nada", async () => {
    await admin.insertInto("platform_installation_status").values({ ...base, id: "singleton" } as never).execute();
    submitHeartbeatMock.mockImplementationOnce(async () => ({ status: 200, data: { success: true, offline_config: { type: "x" }, offline_config_signature: "AA==" } }));
    const r = await runCmsaasHeartbeat();
    expect(r.httpStatus).toBe(200);
    expect(await lerConfigOfflineAtiva(db)).toBeNull();
  });
});

describe("runIacacheUsageBatch", () => {
  it("não envia sem heartbeat bem-sucedido", async () => {
    await admin.insertInto("platform_installation_status").values({ id: "singleton", installation_id: INST, last_heartbeat_ok: false } as never).execute();
    await garantirParIacache(db);
    await registrarUsoOffline(db, uso(1));
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await runIacacheUsageBatch()).toMatchObject({ parou: "sem_heartbeat_ok" });
    expect(f).not.toHaveBeenCalled();
  });
  it("envia assinado, apaga aceito e deixa o recusado morto; sem loop de reenvio", async () => {
    await admin.insertInto("platform_installation_status").values({ ...base, id: "singleton" } as never).execute();
    await garantirParIacache(db);
    await registrarUsoOffline(db, uso(1));
    await registrarUsoOffline(db, uso(2));
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      const corpo = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ success: true, batch_id: corpo.batch_id, duplicate: false, accepted: 1, duplicates: 0, rejected: [{ item_id: corpo.items[1].item_id, reason: "unpriceable" }], billed_cost_usd: 0.1 }), { status: 200 });
    });
    vi.stubGlobal("fetch", f);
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
    await garantirParIacache(db);
    await registrarUsoOffline(db, uso(1));
    const corpos: Array<{ batch_id: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { corpos.push(JSON.parse(init.body as string)); return new Response("{}", { status: 503 }); }));
    expect(await runIacacheUsageBatch()).toMatchObject({ parou: "falha_de_envio", enviados: 0 });
    expect(await runIacacheUsageBatch()).toMatchObject({ parou: "falha_de_envio" });
    expect(corpos[1]!.batch_id).toBe(corpos[0]!.batch_id);
    expect(await admin.selectFrom("ai_offline_outbox").select("attempts").executeTakeFirstOrThrow()).toEqual({ attempts: 2 });
  });
});
