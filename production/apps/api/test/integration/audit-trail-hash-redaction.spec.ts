import { afterAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Bug reportado pelo dono, 24/09/2026: o trigger genérico `audit_log_capture()` grava a linha
 * inteira de `users` em `audit_log` a cada UPDATE — inclusive `password_hash` (migration 0084).
 * A migration 0088 troca o trigger de `users` por `audit_log_capture_users()`, que projeta
 * `to_jsonb(x) - 'password_hash'` antes de gravar. Este teste prova as duas metades da correção:
 * o hash NÃO aparece mais em `changes`, e a alteração continua rastreável (campo não sensível
 * presente, `action`/`entity_id` corretos) — sem isso a "correção" poderia ter sido só apagar
 * o registro inteiro, o que também "resolveria" o vazamento e destruiria a auditoria.
 *
 * Escrita via `getMigratorDb()` (role `cmcrm_migrator`, ignora RLS) — mesmo padrão de
 * `audit-trail.spec.ts`: o trigger dispara independente de RLS, e o teste não precisa de um
 * segundo tenant de contexto só para gravar.
 */
interface AuditChanges {
  old: { name?: string; password_hash?: string } | null;
  new: { name?: string; password_hash?: string } | null;
}

describe("audit-trail: password_hash não é copiado para audit_log em UPDATE de users", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("UPDATE em users.password_hash grava audit_log sem o hash, mas com o campo não sensível alterado", async () => {
    org = await createSyntheticOrg("audit-hash-redaction");
    user = await createSyntheticUser(org, "hash-redaction@audit-hash-redaction.test");

    const fakeHash = "$argon2id$v=19$m=65536,t=3,p=4$fake-hash-nunca-deve-ir-para-audit_log";
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: fakeHash })
      .where("id", "=", user.id)
      .execute();

    const rows = await getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("entity_table", "=", "users")
      .where("entity_id", "=", user.id)
      .where("action", "=", "update")
      .execute();

    expect(rows).toHaveLength(1);
    const changes = rows[0].changes as AuditChanges;

    // A metade que fecha o vazamento: nenhum dos dois lados de `changes` traz a chave
    // `password_hash`, em nenhuma forma — nem valor antigo, nem novo.
    expect(changes.old).not.toHaveProperty("password_hash");
    expect(changes.new).not.toHaveProperty("password_hash");
    expect(JSON.stringify(changes)).not.toContain(fakeHash);

    // A metade que prova que a auditoria continua útil: a linha existe, aponta para o usuário
    // certo, e um campo não sensível (`name`, presente em toda linha de `users`) segue visível —
    // "apagar tudo" também zeraria o vazamento, e não é isso que foi pedido.
    expect(rows[0].entity_id).toBe(user.id);
    expect(changes.old?.name).toBe(user.email);
    expect(changes.new?.name).toBe(user.email);
  });
});
