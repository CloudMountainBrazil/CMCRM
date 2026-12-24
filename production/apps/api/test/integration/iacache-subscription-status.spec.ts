import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { SubscriptionService } from "../../src/modules/platform-operations/subscription.service.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * IAcache desligado (22/12/2026): a tela da Subscrição mostra (só leitura) o uso offline antigo
 * pendente ou recusado, sem `actor_ref` e sem chave.
 */
const migrator = getMigratorDb();
const servico = new SubscriptionService(getAppDb() as never, {} as never);
const ids: string[] = [];

async function item(estado: "pending" | "dead", motivo: string | null, deadAt: string | null) {
  const itemId = `off:${randomUUID()}`;
  ids.push(itemId);
  await sql`
    insert into ai_offline_outbox (item_id, occurred_at, offline_config_version, task_type, provider, model, estimated_billed_usd, actor_ref, state, dead_reason, dead_at)
    values (${itemId}, now(), 1, 'sistema:teste', 'openai', 'gpt-teste', 0.01234, 'Fulana de Tal', ${estado}, ${motivo}, ${deadAt}::timestamptz)
  `.execute(migrator);
  return itemId;
}

afterAll(async () => {
  if (ids.length > 0)
    await sql`delete from ai_offline_outbox where item_id = any(${ids})`.execute(migrator);
  await closeTestDbConnections();
});

describe("SubscriptionService.getIacache", () => {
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
