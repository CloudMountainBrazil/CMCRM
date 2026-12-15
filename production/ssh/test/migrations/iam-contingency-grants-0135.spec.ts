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
 * F4 do CMIaM, C6 — migration 0135: `iam_contingency_code`, `iam_temporary_access` e `code_id`/retenção
 * de `iam_contingency_event`. O que o esquema garante sozinho: RLS forçada, concessões mínimas e os CHECKs
 * do doc 02 §9 (`code_mac` nulo só para alvo administrador até a aprovação; aprovador ≠ quem libera ≠ alvo).
 */
describe("migration 0135: códigos de contingência, liberação temporária e retenção", () => {
  afterAll(closeTestDbConnections);
  const db = () => getMigratorDb();

  it("RLS habilitada e forçada nas duas tabelas novas, com política por organização", async () => {
    for (const tabela of ["iam_contingency_code", "iam_temporary_access"]) {
      const t = await sql<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>`
        select relrowsecurity, relforcerowsecurity from pg_class where relname = ${tabela}
      `.execute(db());
      expect(t.rows[0], tabela).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      const p = await sql<{ cmd: string; qual: string | null; with_check: string | null }>`
        select cmd, qual, with_check from pg_policies where tablename = ${tabela}
      `.execute(db());
      expect(p.rows.map((x) => x.cmd).sort(), tabela).toEqual([
        "DELETE",
        "INSERT",
        "SELECT",
        "UPDATE",
      ]);
      for (const politica of p.rows) {
        expect(`${politica.qual ?? ""}${politica.with_check ?? ""}`).toContain("current_org_id()");
      }
    }
  });

  it("cmcrm_retention tem só SELECT e DELETE em iam_contingency_event, com política por organização", async () => {
    const g = await sql<{ privilege_type: string }>`
      select privilege_type from information_schema.role_table_grants
       where grantee = 'cmcrm_retention' and table_name = 'iam_contingency_event' order by privilege_type
    `.execute(db());
    expect(g.rows.map((x) => x.privilege_type)).toEqual(["DELETE", "SELECT"]);
    const p = await sql<{ cmd: string; qual: string | null }>`
      select cmd, qual from pg_policies
       where tablename = 'iam_contingency_event' and 'cmcrm_retention' = any (roles::text[])
    `.execute(db());
    expect(p.rows.map((x) => x.cmd).sort()).toEqual(["DELETE", "SELECT"]);
    for (const linha of p.rows) expect(linha.qual).toContain("current_org_id()");
  });

  it("restrições: código único por organização; contingency_code_used exige code_id", async () => {
    const org = await createSyntheticOrg("c6-migracao");
    try {
      const user = await createSyntheticUser(org, `u-${randomUUID().slice(0, 6)}@c6mig.test`);
      const codigo = (extra: Record<string, unknown> = {}) =>
        db()
          .insertInto("iam_contingency_code")
          .values({
            organization_id: org.id,
            code_id: randomUUID(),
            local_user_id: user.id,
            code_mac: Buffer.alloc(32, 1),
            pepper_id: "p1",
            identity_epoch: 1,
            ...extra,
          } as never)
          .execute();
      await expect(codigo()).resolves.toBeDefined();
      await expect(codigo()).rejects.toThrow(/iam_contingency_code_mac_key/);
      await expect(codigo({ code_mac: Buffer.alloc(32, 2), identity_epoch: 0 })).rejects.toThrow(
        /epoch_check/,
      );

      const evento = (extra: Record<string, unknown>) =>
        db()
          .insertInto("iam_contingency_event")
          .values({
            organization_id: org.id,
            contingency_event_id: randomUUID(),
            local_user_id: user.id,
            identity_epoch: 1,
            occurred_at: new Date().toISOString(),
            ...extra,
          } as never)
          .execute();
      await expect(evento({ kind: "contingency_code_used" })).rejects.toThrow(/event_code_check/);
      await expect(
        evento({ kind: "contingency_code_used", code_id: randomUUID() }),
      ).resolves.toBeDefined();
      await expect(evento({ kind: "grant_issued" })).resolves.toBeDefined();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("restrições da liberação: ninguém libera a si mesmo; code_mac nulo só para alvo administrador; aprovador ≠ quem libera ≠ alvo; motivo de 10 a 500", async () => {
    const org = await createSyntheticOrg("c6-migracao2");
    try {
      const nome = () => `u-${randomUUID().slice(0, 6)}@c6mig.test`;
      const quemLibera = await createSyntheticUser(org, nome(), "org_admin");
      const alvo = await createSyntheticUser(org, nome());
      const alvoAdmin = await createSyntheticUser(org, nome(), "org_admin");
      const outro = await createSyntheticUser(org, nome(), "org_admin");
      const base = {
        organization_id: org.id,
        local_user_id: alvo.id,
        grant_type: "no_credential",
        granted_by_local_user_id: quemLibera.id,
        target_is_admin: false,
        code_mac: Buffer.alloc(32, 3),
        pepper_id: "p1",
        reason: "motivo com mais de dez caracteres",
        expires_at: new Date(Date.now() + 900_000).toISOString(),
      };
      const inserir = (extra: Record<string, unknown>) =>
        db()
          .insertInto("iam_temporary_access")
          .values({
            ...base,
            ...extra,
            code_mac:
              (extra["code_mac"] as Buffer | null | undefined) === undefined
                ? Buffer.from(randomUUID().replaceAll("-", "").padEnd(32, "0"))
                : (extra["code_mac"] as Buffer | null),
          } as never)
          .execute();
      await expect(inserir({})).resolves.toBeDefined();
      await expect(inserir({ local_user_id: quemLibera.id })).rejects.toThrow(/self_check/);
      await expect(inserir({ reason: "curto" })).rejects.toThrow(/reason_check/);
      await expect(inserir({ reason: "x".repeat(501) })).rejects.toThrow(/reason_check/);
      await expect(inserir({ grant_type: "outro" })).rejects.toThrow(/type_check/);
      // Alvo comum precisa de código desde o início; alvo administrador nasce pendente (code_mac e pepper nulos).
      await expect(inserir({ code_mac: null, pepper_id: null })).rejects.toThrow(/code_check/);
      const pendente = {
        local_user_id: alvoAdmin.id,
        target_is_admin: true,
        code_mac: null,
        pepper_id: null,
      };
      await expect(inserir(pendente)).resolves.toBeDefined();
      // Aprovação: o aprovador é outro, o código existe e há `approved_at`.
      const aprovado = {
        local_user_id: alvoAdmin.id,
        target_is_admin: true,
        second_approver_local_user_id: outro.id,
        approved_at: new Date().toISOString(),
      };
      await expect(inserir(aprovado)).resolves.toBeDefined();
      await expect(
        inserir({ ...aprovado, second_approver_local_user_id: quemLibera.id }),
      ).rejects.toThrow(/approver_check/);
      await expect(
        inserir({ ...aprovado, second_approver_local_user_id: alvoAdmin.id }),
      ).rejects.toThrow(/approver_check/);
      await expect(inserir({ ...aprovado, approved_at: null })).rejects.toThrow(/approver_check/);
      await expect(inserir({ ...aprovado, code_mac: null, pepper_id: null })).rejects.toThrow(
        /approver_check|code_check/,
      );
      await expect(inserir({ ...aprovado, target_is_admin: false })).rejects.toThrow(
        /approver_check/,
      );
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });
});
