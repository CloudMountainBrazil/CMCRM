import {
  createCipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomUUID,
  sign as edSign,
} from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { canonicalJsonDeep } from "integrations-security";
import { createDb, createPool } from "../src/db.js";
import {
  aplicarDesfechoDoLote,
  decidirDesfechoDoLote,
  garantirParIacache,
  lerConfigOfflineAtiva,
  montarCorpoDoLote,
  proximoLote,
  receberOfflineConfig,
  registrarUsoOffline,
  reservarTetoOffline,
  liberarTetoOffline,
  revogarConfigOffline,
  somaPendenteDoOutbox,
  versaoOfflineAplicada,
  type UsoParaOutbox,
} from "../src/iacache.js";

/**
 * IAcache (D17), camada de estado contra o Postgres de TESTE (porta 5546, tmpfs). O emissor do
 * envelope é SIMULADO no formato fixado em `desenho-iacache-keyset.md` §1 (fixture do formato; o
 * servidor real é do CMSaaS). Termina com as tabelas do IAcache vazias e a `installation_id`
 * original restaurada — o banco é compartilhado com os demais specs.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.",
  );
}
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

const INST = "22222222-2222-4222-8222-222222222222";
const pool = createPool(process.env.APP_DATABASE_URL!, 2);
const db = createDb(pool);
const adminPool = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
const admin = createDb(adminPool);
const diaria = generateKeyPairSync("ed25519");
const diariaSpki = diaria.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const chavePublicaDoKid = (kid: string) => (kid === "k1" ? diariaSpki : null);
let instalacaoOriginal: string | null | undefined;

const claro = {
  provider: "openai",
  model: "gpt-x",
  base_url: "https://api.openai.com",
  api_key: "sk-teste-nao-real",
  task_models: [],
  monthly_budget_billed_usd: 10,
  cycle_start: "2026-12-01T00:00:00Z",
  cycle_end: "2027-01-01T00:00:00Z",
  cycle_billed_at_issue_usd: 4,
  prices_billed_per_1m: { input: 1, output: 2, cache_read: 0.5, cache_write: 1 },
};

function emitir(pub: string, version: number, over: Record<string, unknown> = {}) {
  const eph = generateKeyPairSync("x25519");
  const epk = eph.publicKey.export({ type: "spki", format: "der" });
  const inst = Buffer.from(pub, "base64");
  const shared = diffieHellman({
    privateKey: eph.privateKey,
    publicKey: createPublicKey({ key: inst, format: "der", type: "spki" }),
  });
  const K = Buffer.from(
    hkdfSync(
      "sha256",
      shared,
      Buffer.concat([epk.subarray(12), inst.subarray(12)]),
      `cmsaas/offline-config/v1|${INST}|${version}`,
      32,
    ),
  );
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", K, nonce, { authTagLength: 16 });
  c.setAAD(Buffer.from(`${INST}|k1|${version}`));
  const ct = Buffer.concat([c.update(JSON.stringify(claro)), c.final(), c.getAuthTag()]);
  const agora = Date.now();
  const envelope = {
    type: "cmsaas.offline_config",
    schema_version: 1,
    installation_id: INST,
    kid: "k1",
    version,
    status: "active",
    issued_at: new Date(agora - 60_000).toISOString(),
    expires_at: new Date(agora + 71 * 3600_000).toISOString(),
    recipient_fpr: createHash("sha256").update(inst).digest("hex"),
    epk: epk.toString("base64"),
    nonce: nonce.toString("base64"),
    ciphertext: ct.toString("base64"),
    ...over,
  };
  return {
    envelope,
    signatureB64: edSign(
      null,
      Buffer.from(canonicalJsonDeep(envelope)),
      diaria.privateKey,
    ).toString("base64"),
  };
}

const uso = (n: number, usd = 0.5): UsoParaOutbox => ({
  itemId: `off:${randomUUID()}`,
  occurredAt: new Date(Date.UTC(2026, 11, 5, 10, n)).toISOString(),
  offlineConfigVersion: 1,
  taskType: "briefing",
  provider: "openai",
  model: "gpt-x",
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  durationMs: 100,
  status: "ok",
  actorRef: null,
  agentKey: "sistema:briefing-reuniao",
  triggerType: "automation",
  estimatedBilledUsd: usd,
});

async function limpar() {
  await admin.deleteFrom("ai_offline_outbox").execute();
  await admin.deleteFrom("platform_iacache").execute();
}

beforeAll(async () => {
  const r = await admin
    .selectFrom("platform_installation_status")
    .select("installation_id")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  instalacaoOriginal = r === undefined ? undefined : r.installation_id;
  if (r === undefined)
    await sql`insert into platform_installation_status (id, installation_id) values ('singleton', ${INST})`.execute(
      admin,
    );
  else
    await admin
      .updateTable("platform_installation_status")
      .set({ installation_id: INST })
      .where("id", "=", "singleton")
      .execute();
  await limpar();
});
afterEach(limpar);
afterAll(async () => {
  await limpar();
  if (instalacaoOriginal === undefined)
    await admin.deleteFrom("platform_installation_status").where("id", "=", "singleton").execute();
  else
    await admin
      .updateTable("platform_installation_status")
      .set({ installation_id: instalacaoOriginal })
      .where("id", "=", "singleton")
      .execute();
  await pool.end();
  await adminPool.end();
});

describe("par X25519 da instalação", () => {
  it("gera uma vez, é estável, e a privada fica cifrada no banco", async () => {
    const a = await garantirParIacache(db);
    const b = await garantirParIacache(db);
    expect(b.publicSpkiB64).toBe(a.publicSpkiB64);
    const linha = await admin
      .selectFrom("platform_iacache")
      .select("private_key_encrypted")
      .executeTakeFirstOrThrow();
    expect(linha.private_key_encrypted).toMatch(/^[^:]+:[^:]+:[^:]+$/); // iv:tag:ciphertext (encryptSecret)
    expect(linha.private_key_encrypted).not.toContain("MC4CAQAw"); // PKCS8 X25519 em base64 não aparece em claro
  });
  it("API e worker chegando juntos convergem no mesmo par", async () => {
    const [a, b, c] = await Promise.all([
      garantirParIacache(db),
      garantirParIacache(db),
      garantirParIacache(db),
    ]);
    expect(new Set([a.publicSpkiB64, b.publicSpkiB64, c.publicSpkiB64]).size).toBe(1);
    expect(await admin.selectFrom("platform_iacache").select("id").execute()).toHaveLength(1);
  });
});

describe("recepção do offline_config", () => {
  it("aplica, grava cifrado e libera a leitura; replay da mesma versão é recusado", async () => {
    const par = await garantirParIacache(db);
    const r = await receberOfflineConfig(db, {
      ...emitir(par.publicSpkiB64, 1),
      chavePublicaDoKid,
    });
    expect(r).toEqual({ aplicada: true, revogada: false, version: 1 });
    const bruto = await admin
      .selectFrom("platform_iacache")
      .select("config_encrypted")
      .executeTakeFirstOrThrow();
    expect(bruto.config_encrypted).not.toContain("sk-teste-nao-real");
    const em = await lerConfigOfflineAtiva(db);
    expect(em?.config.api_key).toBe("sk-teste-nao-real");
    expect(em?.saldoUsd).toBeCloseTo(6, 6); // 10 − 4 faturado na emissão − 0 offline
    expect(await versaoOfflineAplicada(db)).toBe(1);
    expect(
      await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid }),
    ).toEqual({ aplicada: false, motivo: "versao_antiga" });
  });
  it("assinatura de outra chave não aplica nada", async () => {
    const par = await garantirParIacache(db);
    const r = await receberOfflineConfig(db, {
      ...emitir(par.publicSpkiB64, 1),
      chavePublicaDoKid: () =>
        generateKeyPairSync("ed25519")
          .publicKey.export({ type: "spki", format: "der" })
          .toString("base64"),
    });
    expect(r).toEqual({ aplicada: false, motivo: "assinatura_invalida" });
    expect(await lerConfigOfflineAtiva(db)).toBeNull();
  });
  it("vencido e relógio voltado falham fechado", async () => {
    const par = await garantirParIacache(db);
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid });
    expect(await lerConfigOfflineAtiva(db, new Date(Date.now() + 73 * 3600_000))).toBeNull();
    expect(await lerConfigOfflineAtiva(db, new Date(Date.now() - 30 * 60_000))).toBeNull();
  });
  it("revoked (e 403) param na hora e apagam o claro", async () => {
    const par = await garantirParIacache(db);
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid });
    expect(
      await receberOfflineConfig(db, {
        ...emitir(par.publicSpkiB64, 2, { status: "revoked", ciphertext: "" }),
        chavePublicaDoKid,
      }),
    ).toEqual({ aplicada: true, revogada: true, version: 2 });
    expect(await lerConfigOfflineAtiva(db)).toBeNull();
    expect(
      (
        await admin
          .selectFrom("platform_iacache")
          .select("config_encrypted")
          .executeTakeFirstOrThrow()
      ).config_encrypted,
    ).toBeNull();
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 3), chavePublicaDoKid });
    expect(await lerConfigOfflineAtiva(db)).not.toBeNull();
    await revogarConfigOffline(db, "heartbeat_403");
    expect(await lerConfigOfflineAtiva(db)).toBeNull();
  });
  it("sem instalation_id não recebe", async () => {
    const par = await garantirParIacache(db);
    await admin
      .updateTable("platform_installation_status")
      .set({ installation_id: null })
      .where("id", "=", "singleton")
      .execute();
    try {
      expect(
        await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid }),
      ).toEqual({ aplicada: false, motivo: "sem_instalacao" });
    } finally {
      await admin
        .updateTable("platform_installation_status")
        .set({ installation_id: INST })
        .where("id", "=", "singleton")
        .execute();
    }
  });
});

describe("outbox e teto", () => {
  it("o uso desconta do saldo; nova versão recalcula só o que ainda não foi enviado", async () => {
    const par = await garantirParIacache(db);
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid });
    const a = uso(1, 1.5),
      b = uso(2, 2);
    await registrarUsoOffline(db, a);
    await registrarUsoOffline(db, b);
    expect((await lerConfigOfflineAtiva(db))?.saldoUsd).toBeCloseTo(6 - 3.5, 6);
    expect(await somaPendenteDoOutbox(db)).toBeCloseTo(3.5, 6);
    // o CMSaaS aceitou `a`: sai do outbox; o envelope novo já traz o faturado dele, só `b` segue descontando
    await admin.deleteFrom("ai_offline_outbox").where("item_id", "=", a.itemId).execute();
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 2), chavePublicaDoKid });
    expect((await lerConfigOfflineAtiva(db))?.saldoUsd).toBeCloseTo(6 - 2, 6);
  });
  it("reserva ATÔMICA: concorrentes não passam juntos pelo mesmo saldo (saldo 6, reservas de 2,5 → só 2)", async () => {
    const par = await garantirParIacache(db);
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid });
    const r = await Promise.all([1, 2, 3, 4, 5].map(() => reservarTetoOffline(db, 2.5)));
    expect(r.filter(Boolean)).toHaveLength(2);
    expect((await lerConfigOfflineAtiva(db))?.saldoUsd).toBeCloseTo(6 - 5, 6);
    // devolver a reserva libera o saldo; nunca fica negativo
    await liberarTetoOffline(db, 2.5, 1);
    expect((await lerConfigOfflineAtiva(db))?.saldoUsd).toBeCloseTo(6 - 2.5, 6);
    await liberarTetoOffline(db, 100, 1);
    expect((await lerConfigOfflineAtiva(db))?.saldoUsd).toBeCloseTo(6, 6);
  });
  it("liberarTeto só vale para a config vigente: versão vigente libera, antiga não (config velha não zera teto novo)", async () => {
    const par = await garantirParIacache(db);
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid });
    expect(await reservarTetoOffline(db, 2)).toBe(true); // reserva sob a v1
    // chega a v2: o acumulado recomeça do pendente do outbox (0) e o teto é o da config nova
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 2), chavePublicaDoKid });
    expect(await reservarTetoOffline(db, 1.5)).toBe(true); // reserva sob a v2
    const antes = (await lerConfigOfflineAtiva(db))!.saldoUsd;
    expect(await liberarTetoOffline(db, 2, 1)).toBe(false); // v1 já não é a vigente
    expect((await lerConfigOfflineAtiva(db))!.saldoUsd).toBeCloseTo(antes, 6);
    expect(await liberarTetoOffline(db, 1.5, 2)).toBe(true); // v2 é a vigente
    expect((await lerConfigOfflineAtiva(db))!.saldoUsd).toBeCloseTo(antes + 1.5, 6);
  });
  it("registrarUso troca a reserva pelo custo real na mesma transação", async () => {
    const par = await garantirParIacache(db);
    await receberOfflineConfig(db, { ...emitir(par.publicSpkiB64, 1), chavePublicaDoKid });
    expect(await reservarTetoOffline(db, 3)).toBe(true);
    await registrarUsoOffline(db, uso(1, 1.25), 3);
    expect((await lerConfigOfflineAtiva(db))?.saldoUsd).toBeCloseTo(6 - 1.25, 6);
  });
  it("sem config ativa não há o que reservar", async () => {
    await garantirParIacache(db);
    expect(await reservarTetoOffline(db, 0.01)).toBe(false);
  });
  it("item_id fora do formato off: é recusado pelo banco", async () => {
    await garantirParIacache(db);
    await expect(registrarUsoOffline(db, { ...uso(1), itemId: "abc" })).rejects.toThrow();
    expect(await somaPendenteDoOutbox(db)).toBe(0); // a transação desfez o acumulado também
  });
});

describe("usage-batch: congelar, reenviar, desfechos", () => {
  it("o lote congelado volta IGUAL no reenvio (mesmo batch_id e itens; só sent_at muda)", async () => {
    await garantirParIacache(db);
    for (let i = 0; i < 3; i += 1) await registrarUsoOffline(db, uso(i));
    const l1 = await proximoLote(db);
    expect(l1?.linhas).toHaveLength(3);
    await registrarUsoOffline(db, uso(9)); // chegou depois do congelamento: NÃO entra no lote em voo
    const falha = decidirDesfechoDoLote(
      503,
      null,
      l1!.linhas.map((x) => x.item_id),
      0,
    );
    await aplicarDesfechoDoLote(db, l1!, falha);
    const l2 = await proximoLote(db);
    expect(l2?.batchId).toBe(l1?.batchId);
    expect(l2?.sequence).toBe(l1?.sequence);
    const itens = (c: string) => (JSON.parse(c) as { items: unknown[] }).items;
    const c1 = montarCorpoDoLote(l1!, INST, new Date("2026-12-05T12:00:00Z"));
    const c2 = montarCorpoDoLote(l2!, INST, new Date("2026-12-05T12:30:00Z"));
    expect(itens(c2)).toEqual(itens(c1));
    expect(JSON.parse(c2)).toMatchObject({
      type: "cmsaas.usage_batch",
      schema_version: 1,
      installation_id: INST,
      batch_id: l1!.batchId,
      sequence: l1!.sequence,
    });
    expect(c1).not.toBe(c2);
  });
  it("200: accepted/duplicates saem; rejected fica morto com o motivo e não volta num lote", async () => {
    await garantirParIacache(db);
    const us = [uso(1), uso(2), uso(3)];
    for (const u of us) await registrarUsoOffline(db, u);
    const lote = (await proximoLote(db))!;
    const ids = lote.linhas.map((l) => l.item_id);
    const d = decidirDesfechoDoLote(
      200,
      {
        success: true,
        batch_id: lote.batchId,
        duplicate: false,
        accepted: 2,
        duplicates: 0,
        rejected: [{ item_id: ids[1], reason: "too_late" }],
        billed_cost_usd: 1,
      },
      ids,
      0,
    );
    await aplicarDesfechoDoLote(db, lote, d);
    const sobrou = await admin
      .selectFrom("ai_offline_outbox")
      .select(["item_id", "state", "dead_reason"])
      .execute();
    expect(sobrou).toEqual([{ item_id: ids[1], state: "dead", dead_reason: "too_late" }]);
    expect(await proximoLote(db)).toBeNull();
    expect(await somaPendenteDoOutbox(db)).toBe(0);
  });
  it("200 com duplicate:true apaga o lote todo", async () => {
    await garantirParIacache(db);
    await registrarUsoOffline(db, uso(1));
    const lote = (await proximoLote(db))!;
    await aplicarDesfechoDoLote(
      db,
      lote,
      decidirDesfechoDoLote(
        200,
        { success: true, duplicate: true, rejected: [] },
        lote.linhas.map((l) => l.item_id),
        0,
      ),
    );
    expect(await admin.selectFrom("ai_offline_outbox").selectAll().execute()).toHaveLength(0);
  });
  it("409 batch_conflict refaz o lote com batch_id novo; 4xx de contrato morre após as tentativas", async () => {
    await garantirParIacache(db);
    await registrarUsoOffline(db, uso(1));
    const l1 = (await proximoLote(db))!;
    await aplicarDesfechoDoLote(
      db,
      l1,
      decidirDesfechoDoLote(
        409,
        { code: "batch_conflict" },
        l1.linhas.map((l) => l.item_id),
        0,
      ),
    );
    const l2 = (await proximoLote(db))!;
    expect(l2.batchId).not.toBe(l1.batchId);
    const ids = l2.linhas.map((l) => l.item_id);
    expect(decidirDesfechoDoLote(400, {}, ids, 0)).toMatchObject({
      tipo: "tentar_depois",
      definitivo: false,
    });
    const final = decidirDesfechoDoLote(400, {}, ids, 4);
    expect(final).toMatchObject({ definitivo: true });
    await aplicarDesfechoDoLote(db, l2, final);
    expect(
      (await admin.selectFrom("ai_offline_outbox").select("state").executeTakeFirstOrThrow()).state,
    ).toBe("dead");
    expect(await proximoLote(db)).toBeNull();
  });
  it("401/403/429/5xx/rede só tentam de novo, nunca matam", () => {
    for (const s of [0, 401, 403, 408, 429, 500, 503])
      expect(decidirDesfechoDoLote(s, null, ["off:x"], 99)).toMatchObject({
        tipo: "tentar_depois",
        definitivo: false,
      });
  });
  it("limite de 500 itens por lote", async () => {
    await garantirParIacache(db);
    const base = new Date(Date.UTC(2026, 11, 5)).toISOString();
    await sql`insert into ai_offline_outbox (item_id, occurred_at, offline_config_version, task_type, provider, model, estimated_billed_usd)
      select 'off:' || gen_random_uuid(), ${base}::timestamptz + (g || ' seconds')::interval, 1, 't', 'p', 'm', 0.01 from generate_series(1, 520) g`.execute(
      admin,
    );
    expect((await proximoLote(db))?.linhas).toHaveLength(500);
  });
});
