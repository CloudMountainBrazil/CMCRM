import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { createDb, createPool } from "../src/db.js";
import {
  aplicarDesfechoDoLote,
  decidirDesfechoDoLote,
  montarCorpoDoLote,
  proximoLote,
  somaPendenteDoOutbox,
} from "../src/iacache.js";

/**
 * O que sobrou do IAcache contra o Postgres de TESTE: prestar contas do uso feito ANTES de o modo
 * offline ser desligado (22/12/2026). Termina com as tabelas do IAcache vazias.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.",
  );
}

const INST = "22222222-2222-4222-8222-222222222222";
const pool = createPool(process.env.APP_DATABASE_URL!, 2);
const db = createDb(pool);
const adminPool = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
const admin = createDb(adminPool);

/** Linha que o modo offline deixou no outbox antes de ser desligado. */
const uso = (n: number) => ({
  item_id: `off:${randomUUID()}`,
  occurred_at: new Date(Date.UTC(2026, 11, 5, 10, n)).toISOString(),
  offline_config_version: 1,
  task_type: "briefing",
  provider: "openai",
  model: "gpt-x",
  estimated_billed_usd: "0.5",
});
const semear = (linha: ReturnType<typeof uso>) =>
  admin.insertInto("ai_offline_outbox").values(linha).execute();

async function limpar() {
  await admin.deleteFrom("ai_offline_outbox").execute();
  await admin.deleteFrom("platform_iacache").execute();
}
beforeAll(limpar);
afterEach(limpar);
afterAll(async () => {
  await pool.end();
  await adminPool.end();
});

describe("usage-batch: congelar, reenviar, desfechos", () => {
  it("o lote congelado volta IGUAL no reenvio (mesmo batch_id e itens; só sent_at muda)", async () => {
    for (let i = 0; i < 3; i += 1) await semear(uso(i));
    const l1 = await proximoLote(db);
    expect(l1?.linhas).toHaveLength(3);
    await semear(uso(9)); // chegou depois do congelamento: NÃO entra no lote em voo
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
    const us = [uso(1), uso(2), uso(3)];
    for (const u of us) await semear(u);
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
    await semear(uso(1));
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
    await semear(uso(1));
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
    const base = new Date(Date.UTC(2026, 11, 5)).toISOString();
    await sql`insert into ai_offline_outbox (item_id, occurred_at, offline_config_version, task_type, provider, model, estimated_billed_usd)
      select 'off:' || gen_random_uuid(), ${base}::timestamptz + (g || ' seconds')::interval, 1, 't', 'p', 'm', 0.01 from generate_series(1, 520) g`.execute(
      admin,
    );
    expect((await proximoLote(db))?.linhas).toHaveLength(500);
  });
});
