import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createTestTenant, dropTestTenant, insertCompany, type TestTenant } from "./setup.js";
import { withTenant } from "../src/tenant-context.js";

describe("pooling de conexão x contexto de tenant (doc 06 §22, critério 'pooling')", () => {
  let tenantA: TestTenant;
  let tenantB: TestTenant;

  beforeAll(async () => {
    tenantA = await createTestTenant("pool-tenant-a");
    tenantB = await createTestTenant("pool-tenant-b");
    await insertCompany(tenantA, { name: "A — dado que não pode vazar" });
    await insertCompany(tenantB, { name: "B — dado que não pode vazar" });
  });

  afterAll(async () => {
    await dropTestTenant(tenantA.organizationId);
    await dropTestTenant(tenantB.organizationId);
  });

  it("withTenant() (set_config transaction-local) é seguro mesmo forçando reuso da mesma conexão física", async () => {
    // max: 1 força as duas transações a reusarem o mesmo socket TCP em sequência —
    // é exatamente o cenário onde um SET de sessão vazaria contexto entre requisições.
    const singleConnPool = new Pool({ connectionString: process.env.APP_DATABASE_URL, max: 1 });
    const { createDb } = await import("../src/db.js");
    const singleConnDb = createDb(singleConnPool);
    try {
      const asA = await withTenant(singleConnDb, { organizationId: tenantA.organizationId }, (trx) =>
        trx.selectFrom("companies").select("name").execute(),
      );
      const asB = await withTenant(singleConnDb, { organizationId: tenantB.organizationId }, (trx) =>
        trx.selectFrom("companies").select("name").execute(),
      );
      expect(asA.map((c) => c.name)).toEqual(["A — dado que não pode vazar"]);
      expect(asB.map((c) => c.name)).toEqual(["B — dado que não pode vazar"]);
    } finally {
      await singleConnPool.end();
    }
  });

  it("PROVA DO PERIGO: SET de sessão (não SET LOCAL) vaza contexto para a próxima transação que reusa a conexão", async () => {
    // Pool próprio, tamanho 1, para garantir determinismo do reuso de conexão física.
    const dangerPool = new Pool({ connectionString: process.env.APP_DATABASE_URL, max: 1 });
    try {
      // Requisição 1: seta contexto no NÍVEL DE SESSÃO (bug clássico — SET em vez de SET
      // LOCAL/set_config(...,true)) e libera a conexão de volta ao pool sem resetar.
      const client1 = await dangerPool.connect();
      await client1.query("begin");
      await client1.query("select set_config('app.current_org_id', $1, false)", [tenantA.organizationId]);
      const rowsReq1 = await client1.query("select name from companies");
      await client1.query("commit");
      client1.release(); // sem RESET ALL — connection volta "suja" ao pool

      expect(rowsReq1.rows.map((r: { name: string }) => r.name)).toEqual(["A — dado que não pode vazar"]);

      // Requisição 2, tenant diferente: abre uma NOVA transação mas, como o pool tem
      // tamanho 1, reusa fisicamente a MESMA conexão TCP que ainda carrega o app.current_org_id
      // da requisição 1. Se o código "esquecer" de setar o contexto desta vez (outro bug
      // plausível: um branch de código que não passa pelo helper withTenant), o Postgres
      // não tem como saber que isto é uma requisição nova — SET de sessão sobrevive ao
      // commit/rollback, só é limpo por DISCARD ALL ou fim da conexão física.
      const client2 = await dangerPool.connect();
      await client2.query("begin");
      const rowsReq2 = await client2.query("select name from companies"); // sem set_config nenhum
      await client2.query("commit");
      client2.release();

      // Isto é o vazamento: a "requisição 2" (que deveria ser neutra/sem tenant) está
      // enxergando o tenant A por causa do contexto residual da conexão reciclada —
      // exatamente por isso withTenant() usa set_config(..., true), nunca SET simples.
      expect(rowsReq2.rows.map((r: { name: string }) => r.name)).toEqual(["A — dado que não pode vazar"]);
    } finally {
      await dangerPool.end();
    }
  });
});
