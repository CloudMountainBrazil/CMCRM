import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
} from "../helpers/test-db.js";

/**
 * Migration 0130 (CMIaM F3, C-3): `iam_contingency_event`. O comportamento (envio P06, outcomes,
 * idempotência) é provado em `cmiam-contingency-reconcile.spec.ts`; aqui só a FORMA que o banco
 * garante sozinho: RLS forçada, concessões mínimas (sem DELETE) e as restrições do contrato.
 */
describe("migration 0130: iam_contingency_event", () => {
  afterAll(closeTestDbConnections);
  const db = () => getMigratorDb();

  it("RLS habilitada e FORÇADA, com política por organização em select, insert e update", async () => {
    const t = await sql<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>`
      select relrowsecurity, relforcerowsecurity from pg_class where relname = 'iam_contingency_event'
    `.execute(db());
    expect(t.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const p = await sql<{ cmd: string; qual: string | null; with_check: string | null }>`
      select cmd, qual, with_check from pg_policies
       where tablename = 'iam_contingency_event' and 'cmcrm_retention' <> all (roles::text[])
    `.execute(db());
    // As políticas de `cmcrm_retention` (migration 0135) são provadas no spec da 0135.
    expect(p.rows.map((x) => x.cmd).sort()).toEqual(["INSERT", "SELECT", "UPDATE"]);
    for (const politica of p.rows) {
      expect(`${politica.qual ?? ""}${politica.with_check ?? ""}`).toContain("current_org_id()");
    }
  });

  it("cmcrm_app lê, grava e atualiza, mas NÃO apaga o evento", async () => {
    const r = await sql<{ privilege_type: string }>`
      select privilege_type from information_schema.role_table_grants
       where grantee = 'cmcrm_app' and table_name = 'iam_contingency_event' order by privilege_type
    `.execute(db());
    expect(r.rows.map((x) => x.privilege_type)).toEqual(["INSERT", "SELECT", "UPDATE"]);
  });

  it("restrições: tipo e época válidos, confirmação só com o par (resultado, instante), uma linha por evento", async () => {
    const org = await createSyntheticOrg("c3-migracao");
    try {
      const user = await createSyntheticUser(org, "u@c3mig.test");
      const base = {
        organization_id: org.id,
        local_user_id: user.id,
        identity_epoch: 1,
        occurred_at: new Date().toISOString(),
      };
      const inserir = (extra: Record<string, unknown>) =>
        db()
          .insertInto("iam_contingency_event")
          .values({ ...base, contingency_event_id: randomUUID(), ...extra } as never)
          .execute();
      await expect(inserir({})).resolves.toBeDefined();
      await expect(inserir({ kind: "qualquer" })).rejects.toThrow(/kind_check/);
      await expect(inserir({ identity_epoch: 0 })).rejects.toThrow(/epoch_check/);
      const id = randomUUID();
      await inserir({ contingency_event_id: id });
      await expect(inserir({ contingency_event_id: id })).rejects.toThrow(/pkey|duplicate/);
      const atualizar = (resultado: string, quando: string | null) =>
        sql`update iam_contingency_event
               set reconcile_outcome = ${resultado}, reconciled_at = ${quando}
             where contingency_event_id = ${id}`.execute(db());
      await expect(atualizar("accepted", null)).rejects.toThrow(/confirmation_check/);
      await expect(atualizar("retry", new Date().toISOString())).rejects.toThrow(
        /confirmation_check/,
      );
      await expect(atualizar("accepted", new Date().toISOString())).resolves.toBeDefined();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });
});
