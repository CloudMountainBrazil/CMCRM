import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDbConnections, getMigratorDb } from "../helpers/test-db.js";

/**
 * Migration 0128 (CMIaM F3, C-1): `iam_link_state`, `iam_availability_evidence` e
 * `iam_refusal_ledger`. O comportamento (estado, feed, comando) é provado em
 * `cmiam-contingency.spec.ts`; aqui só a FORMA que o banco garante sozinho: RLS forçada, políticas
 * por organização, concessões mínimas e as restrições que impedem valor fora do contrato.
 */
const TABELAS = ["iam_link_state", "iam_availability_evidence", "iam_refusal_ledger"] as const;

describe("migration 0128: contingência (estado, evidência, livro de recusas)", () => {
  afterAll(closeTestDbConnections);

  it.each(TABELAS)("%s: RLS habilitada e FORÇADA, com política por organização", async (tabela) => {
    const db = getMigratorDb();
    const t = await sql<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>`
      select relrowsecurity, relforcerowsecurity from pg_class where relname = ${tabela}
    `.execute(db);
    expect(t.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const p = await sql<{ cmd: string; qual: string | null; with_check: string | null }>`
      select cmd, qual, with_check from pg_policies where tablename = ${tabela}
    `.execute(db);
    expect(p.rows.length).toBeGreaterThanOrEqual(2);
    for (const politica of p.rows) {
      expect(`${politica.qual ?? ""}${politica.with_check ?? ""}`).toContain("current_org_id()");
    }
  });

  async function privilegios(papel: string, tabela: string): Promise<string[]> {
    const r = await sql<{ privilege_type: string }>`
      select privilege_type from information_schema.role_table_grants
       where grantee = ${papel} and table_name = ${tabela} order by privilege_type
    `.execute(getMigratorDb());
    return r.rows.map((x) => x.privilege_type);
  }

  it("concessões mínimas: nenhum papel apaga o livro de recusas nem o estado", async () => {
    expect(await privilegios("cmcrm_app", "iam_link_state")).toEqual([
      "INSERT",
      "SELECT",
      "UPDATE",
    ]);
    expect(await privilegios("cmcrm_iam_admin", "iam_link_state")).toEqual([
      "INSERT",
      "SELECT",
      "UPDATE",
    ]);
    expect(await privilegios("cmcrm_app", "iam_availability_evidence")).toEqual([
      "INSERT",
      "SELECT",
    ]);
    expect(await privilegios("cmcrm_iam_admin", "iam_availability_evidence")).toEqual([
      "INSERT",
      "SELECT",
    ]);
    expect(await privilegios("cmcrm_app", "iam_refusal_ledger")).toEqual([
      "INSERT",
      "SELECT",
      "UPDATE",
    ]);
    // O comando local só LÊ o livro: a recusa durável não sai por ele (doc 02 §5).
    expect(await privilegios("cmcrm_iam_admin", "iam_refusal_ledger")).toEqual(["SELECT"]);
    expect(await privilegios("cmcrm_iam_admin", "notifications")).toContain("INSERT");
  });

  it("o CHECK impede estado, classe e código de recusa fora do contrato", async () => {
    const db = getMigratorDb();
    const org = await db
      .insertInto("organizations")
      .values({ name: "0128", slug: `m0128-${Date.now()}` })
      .returning("id")
      .executeTakeFirstOrThrow();
    try {
      await expect(
        db
          .insertInto("iam_link_state")
          .values({ organization_id: org.id, state: "ABERTO" })
          .execute(),
      ).rejects.toThrow(/iam_link_state_state_check/);
      await expect(
        db
          .insertInto("iam_link_state")
          .values({ organization_id: org.id, security_cursor: "01" })
          .execute(),
      ).rejects.toThrow(/iam_link_state_cursor_check/);
      await expect(
        db
          .insertInto("iam_availability_evidence")
          .values({
            organization_id: org.id,
            class: "talvez",
            reason: "x",
            state_from: "NORMAL",
            state_to: "NORMAL",
          })
          .execute(),
      ).rejects.toThrow(/iam_availability_evidence_class_check/);
    } finally {
      await db.deleteFrom("organizations").where("id", "=", org.id).execute();
    }
  });
});
