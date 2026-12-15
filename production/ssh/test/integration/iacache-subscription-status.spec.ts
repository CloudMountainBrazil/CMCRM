import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { SubscriptionService } from "../../src/modules/platform-operations/subscription.service.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * D17, contrato C1 §2c/§2d: a tela da Subscrição mostra (só leitura) a impressão SHA-256 da pública
 * X25519 da instalação e os itens `dead` do outbox com o motivo — sem `actor_ref`, sem chave, sem
 * envelope. `platform_iacache`/`ai_offline_outbox` são globais: o spec guarda o que havia e restaura.
 */
const migrator = getMigratorDb();
const servico = new SubscriptionService(getAppDb() as never, {} as never);
const SPKI = Buffer.concat([
  Buffer.from("302a300506032b656e032100", "hex"),
  Buffer.alloc(32, 7),
]).toString("base64");
const ids: string[] = [];
let antes: { public_key_spki: string | null } | undefined;

async function item(estado: "pending" | "dead", motivo: string | null, deadAt: string | null) {
  const itemId = `off:${randomUUID()}`;
  ids.push(itemId);
  await sql`
    insert into ai_offline_outbox (item_id, occurred_at, offline_config_version, task_type, provider, model, estimated_billed_usd, actor_ref, state, dead_reason, dead_at)
    values (${itemId}, now(), 1, 'sistema:teste', 'openai', 'gpt-teste', 0.01234, 'Fulana de Tal', ${estado}, ${motivo}, ${deadAt}::timestamptz)
  `.execute(migrator);
  return itemId;
}

beforeAll(async () => {
  antes = await migrator
    .selectFrom("platform_iacache")
    .select("public_key_spki")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  await sql`
    insert into platform_iacache (id, public_key_spki)
    values ('singleton', ${SPKI})
    on conflict (id) do update set public_key_spki = excluded.public_key_spki
  `.execute(migrator);
});

afterAll(async () => {
  if (ids.length > 0)
    await sql`delete from ai_offline_outbox where item_id = any(${ids})`.execute(migrator);
  if (antes)
    await sql`update platform_iacache set public_key_spki = ${antes.public_key_spki} where id = 'singleton'`.execute(
      migrator,
    );
  else await sql`delete from platform_iacache where id = 'singleton'`.execute(migrator);
  await closeTestDbConnections();
});

describe("SubscriptionService.getIacache", () => {
  it("impressão = SHA-256 hex minúsculo da SPKI guardada", async () => {
    const r = await servico.getIacache();
    expect(r.fingerprintSha256).toBe(
      createHash("sha256").update(Buffer.from(SPKI, "base64")).digest("hex"),
    );
    expect(r.fingerprintSha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("itens dead aparecem com o motivo; pendentes só contam; nada pessoal sai", async () => {
    const base = await servico.getIacache();
    const morto = await item("dead", "unpriceable", new Date().toISOString());
    await item("pending", null, null);
    const r = await servico.getIacache();
    expect(r.pendentes).toBe(base.pendentes + 1);
    expect(r.mortosTotal).toBe(base.mortosTotal + 1);
    const m = r.mortos.find((x) => x.itemId === morto);
    expect(m).toMatchObject({
      reason: "unpriceable",
      taskType: "sistema:teste",
      provider: "openai",
      model: "gpt-teste",
      estimatedBilledUsd: "0.01234000",
    });
    expect(JSON.stringify(r)).not.toContain("Fulana");
    expect(JSON.stringify(r)).not.toMatch(/api_key|private/);
  });
});
