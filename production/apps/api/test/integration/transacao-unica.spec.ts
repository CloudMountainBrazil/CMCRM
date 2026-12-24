import { sql, type Kysely, type Transaction } from "kysely";
import { comTransacaoUnica, withTenant, type Database, type TenantContext } from "db";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDbConnections, getAppDb } from "../helpers/test-db.js";

const ctx: TenantContext = { organizationId: "00000000-0000-4000-8000-000000000001" };
const outro: TenantContext = { organizationId: "00000000-0000-4000-8000-000000000002" };

async function onde(db: Kysely<Database>, c: TenantContext) {
  return withTenant(db, c, async (trx: Transaction<Database>) => {
    const r = await sql<{ tx: string; org: string }>`
      select txid_current()::text as tx, current_setting('app.current_org_id') as org`.execute(trx);
    return r.rows[0]!;
  });
}

describe("comTransacaoUnica", () => {
  afterAll(closeTestDbConnections);

  it("mesmo contexto divide a transação; outro contexto e o depois do commit não", async () => {
    const db = getAppDb();
    let solto: () => Promise<{ tx: string }> = () => Promise.reject(new Error("não definido"));
    const [a, b, c] = await comTransacaoUnica(db, ctx, async () => {
      solto = () => onde(db, ctx);
      return Promise.all([onde(db, ctx), onde(db, ctx), onde(db, outro)]);
    });
    expect(a.tx).toBe(b.tx);
    expect(c.tx).not.toBe(a.tx);
    expect(c.org).toBe(outro.organizationId);
    expect((await solto()).tx).not.toBe(a.tx);
  });

  it("erro de banco engolido lá dentro: repete com uma transação por chamada", async () => {
    const db = getAppDb();
    let vezes = 0;
    const [antes, depois] = await comTransacaoUnica(db, ctx, async () => {
      vezes += 1;
      const antes = await onde(db, ctx);
      await withTenant(db, ctx, (trx) => sql`select 1/0`.execute(trx)).catch(() => undefined);
      const depois = await onde(db, ctx).catch(() => null);
      return [antes, depois] as const;
    });
    expect(vezes).toBe(2);
    expect(depois).not.toBeNull();
    expect(depois!.tx).not.toBe(antes.tx);
  });
});
