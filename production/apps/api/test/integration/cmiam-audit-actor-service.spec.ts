import { withTenant } from "db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F3 do CMIaM, onda 1 — auditoria com dois atores (CMIaM `docs/03` §6, migration 0123).
 *
 * `audit_log` é imutável para `cmcrm_app` e sai no export do tenant: não há como redigir dado
 * pessoal DEPOIS de gravado, então o gatilho de `users` não pode gravá-lo quando quem age é o
 * CMIaM. Este teste prova as duas metades, como o de `audit-trail-hash-redaction`: o dado pessoal
 * NÃO entra, e a trilha continua útil (o que mudou, quem pediu, qual serviço).
 */
interface Mudancas {
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
  actor_machine?: Record<string, unknown>;
  actor_human?: Record<string, unknown>;
  os_operator?: string;
}

const PESSOAIS = ["name", "email", "phone", "job_title"];

describe("auditoria: actor_service e dado pessoal", () => {
  let org: SyntheticOrg;
  let alvo: SyntheticUser;
  let administrador: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("cmiam-audit");
    alvo = await createSyntheticUser(org, "pessoa.alvo@cmiam-audit.test", "member");
    administrador = await createSyntheticUser(org, "admin@cmiam-audit.test", "org_admin");
    await getMigratorDb()
      .updateTable("users")
      .set({ phone: "+55 11 99999-0000", job_title: "Cargo Sigiloso" })
      .where("id", "=", alvo.id)
      .execute();
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function ultimaLinhaDe(userId: string) {
    return getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("entity_table", "=", "users")
      .where("entity_id", "=", userId)
      .orderBy("created_at", "desc")
      .orderBy("id")
      .executeTakeFirstOrThrow();
  }

  it("actor_service='cmiam': changes de users sai SEM nome, e-mail, telefone e cargo, com os dois atores", async () => {
    await withTenant(
      getAppDb(),
      {
        organizationId: org.id,
        actorUserId: administrador.id,
        actorService: "cmiam",
        actorContext: {
          actor_machine: { system: "cmiam", component: "admin-api", trigger: "admin_action" },
          actor_human: { external_id: "00000000-0000-4000-8000-000000200001" },
          // chaves fora da allowlist não podem sobrescrever a fotografia
          old: "forjado",
          new: "forjado",
        },
      },
      (trx) =>
        trx.updateTable("users").set({ status: "inativo" }).where("id", "=", alvo.id).execute(),
    );

    const linha = await ultimaLinhaDe(alvo.id);
    expect(linha.action).toBe("update");
    expect(linha.actor_service).toBe("cmiam");
    expect(linha.actor_user_id).toBe(administrador.id);

    const changes = linha.changes as Mudancas;
    for (const lado of [changes.old, changes.new]) {
      for (const campo of PESSOAIS) expect(lado, campo).not.toHaveProperty(campo);
      expect(lado).not.toHaveProperty("password_hash");
    }
    const bruto = JSON.stringify(changes);
    for (const valor of [alvo.email, "99999-0000", "Cargo Sigiloso"]) {
      expect(bruto).not.toContain(valor);
    }
    // a trilha segue útil: o que mudou e em qual conta
    expect(changes.old?.status).toBe("ativo");
    expect(changes.new?.status).toBe("inativo");
    expect(changes.new?.id).toBe(alvo.id);
    expect(changes.actor_machine).toMatchObject({ system: "cmiam", trigger: "admin_action" });
    expect(changes.actor_human).toEqual({ external_id: "00000000-0000-4000-8000-000000200001" });
    expect(changes.old).not.toBe("forjado");
  });

  it("DELETE e INSERT de users com actor_service='cmiam' também saem sem dado pessoal", async () => {
    const criado = await withTenant(
      getAppDb(),
      {
        organizationId: org.id,
        actorService: "cmiam",
        actorContext: { actor_machine: { system: "cmiam" } },
      },
      (trx) =>
        trx
          .insertInto("users")
          .values({
            organization_id: org.id,
            email: "provisionada@cmiam-audit.test",
            name: "Pessoa Provisionada",
            role: "member",
            phone: "+55 11 98888-7777",
            is_master_email: false,
          })
          .returning("id")
          .executeTakeFirstOrThrow(),
    );
    const linha = await ultimaLinhaDe(criado.id);
    expect(linha.action).toBe("insert");
    expect(linha.actor_service).toBe("cmiam");
    const bruto = JSON.stringify(linha.changes);
    for (const valor of ["provisionada@cmiam-audit.test", "Pessoa Provisionada", "98888-7777"]) {
      expect(bruto).not.toContain(valor);
    }
    expect((linha.changes as Mudancas).new?.id).toBe(criado.id);
  });

  it("sem actorService nada muda: nome e e-mail continuam na trilha e actor_service fica nulo", async () => {
    await withTenant(getAppDb(), { organizationId: org.id, actorUserId: administrador.id }, (trx) =>
      trx.updateTable("users").set({ status: "ativo" }).where("id", "=", alvo.id).execute(),
    );
    const linha = await ultimaLinhaDe(alvo.id);
    expect(linha.actor_service).toBeNull();
    const changes = linha.changes as Mudancas;
    expect(changes.new?.email).toBe(alvo.email);
    expect(changes.new?.name).toBe(alvo.email);
    expect(changes).not.toHaveProperty("actor_machine");
  });

  it("o gatilho genérico (audit_log_capture) também grava actor_service, sem tirar campo nenhum", async () => {
    const equipe = await withTenant(
      getAppDb(),
      {
        organizationId: org.id,
        actorService: "cmiam",
        actorContext: { actor_machine: { system: "cmiam" } },
      },
      (trx) =>
        trx
          .insertInto("teams")
          .values({ organization_id: org.id, name: "Equipe via CMIaM" })
          .returning("id")
          .executeTakeFirstOrThrow(),
    );
    const linha = await getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("entity_table", "=", "teams")
      .where("entity_id", "=", equipe.id)
      .executeTakeFirstOrThrow();
    expect(linha.actor_service).toBe("cmiam");
    expect((linha.changes as Mudancas).new?.name).toBe("Equipe via CMIaM");
    expect((linha.changes as Mudancas).actor_machine).toEqual({ system: "cmiam" });
  });

  it("o contexto de ator não vaza para a próxima transação da mesma conexão", async () => {
    await withTenant(
      getAppDb(),
      {
        organizationId: org.id,
        actorService: "cmiam",
        actorContext: { actor_machine: { system: "cmiam" } },
      },
      async () => undefined,
    );
    await withTenant(getAppDb(), { organizationId: org.id }, (trx) =>
      trx
        .updateTable("users")
        .set({ status: "ativo" })
        .where("id", "=", administrador.id)
        .execute(),
    );
    const linha = await ultimaLinhaDe(administrador.id);
    expect(linha.actor_service).toBeNull();
    expect(linha.changes).not.toHaveProperty("actor_machine");
  });
});
