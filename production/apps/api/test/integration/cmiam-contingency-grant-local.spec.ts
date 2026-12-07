import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDb, createPool, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CmiamCommandError } from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { liberarLocalmente } from "../../src/modules/cmiam-contingency/cmiam-contingency.commands.js";
import { ContingencyPeppers } from "../../src/modules/cmiam-contingency/contingency-peppers.js";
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
 * F4 do CMIaM, C7 — `cmiam-contingency grant` (doc 02 §3.4 e §9, D-4): a liberação local, sem
 * administrador, pelo servidor. Roda como `cmcrm_iam_admin` (a role real do comando), o que prova os
 * grants da migration 0136. O que se prova: recusa fora de contingência, recusa por vínculo/recusa
 * durável/conta inativa (condição 5), recusa de motivo curto (6), sonda `available` fecha (1), e o
 * sucesso: autor = operador do SO (sem `users`), alerta crítico, auditoria, evento P06 `grant_issued`,
 * alvo administrador sem segunda aprovação, e o código só existe como HMAC.
 */
const PROBE_FORA = async () => ({ cls: "unavailable" as const, reason: "timeout" });
const MOTIVO = "sem administrador disponivel, chamado 4711";

describe("F4 C7: cmiam-contingency grant (D-4)", () => {
  const m = getMigratorDb();
  let iamAdmin: Kysely<Database>;
  let org: SyntheticOrg;
  let alvo: SyntheticUser;
  let admin: SyntheticUser;
  let pepperDir: string;
  // a trilha e imutavel (guarda 0149): em vez de apagar o audit_log, cada teste le so o que nasceu depois do inicio dele
  let desde: Date;
  let peppers: ContingencyPeppers;

  async function estado(state: string): Promise<void> {
    await m.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute();
    await m
      .insertInto("iam_link_state")
      .values({ organization_id: org.id, state, ever_available: true })
      .execute();
  }
  async function vincular(userId: string): Promise<void> {
    await m
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: userId,
        external_id: randomUUID(),
        status: "active",
        last_known_epoch: "3",
      })
      .execute();
  }
  const liberar = (extra: Record<string, unknown> = {}) =>
    liberarLocalmente(iamAdmin, org.id, {
      localUserId: alvo.id,
      grantType: "mfa_waiver",
      reason: MOTIVO,
      operator: "operador-so",
      probe: PROBE_FORA,
      peppers,
      ...extra,
    });
  const linhas = () =>
    m
      .selectFrom("iam_temporary_access")
      .selectAll()
      .where("organization_id", "=", org.id)
      .execute();
  async function recusa(p: Promise<unknown>, codigo: string): Promise<void> {
    const erro = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(erro).toBeInstanceOf(CmiamCommandError);
    expect((erro as CmiamCommandError).code).toBe(codigo);
    expect(await linhas()).toHaveLength(0);
  }

  beforeAll(async () => {
    const url = process.env.IAM_ADMIN_DATABASE_URL;
    if (!url)
      throw new Error("IAM_ADMIN_DATABASE_URL ausente — packages/db/.env.test desatualizado");
    iamAdmin = createDb(createPool(url, 2));
    pepperDir = mkdtempSync(path.join(tmpdir(), "c7-pepper-"));
    const arquivo = path.join(pepperDir, "contingency-pepper");
    writeFileSync(arquivo, Buffer.alloc(32, 7), { mode: 0o600 });
    chmodSync(arquivo, 0o600);
    peppers = new ContingencyPeppers({
      CMIAM_CONTINGENCY_PEPPER_FILE: arquivo,
      CMIAM_CONTINGENCY_PEPPER_ID: "p1",
    } as NodeJS.ProcessEnv);
    org = await createSyntheticOrg("c7-grant-local");
    await m
      .insertInto("iam_integration")
      .values({
        organization_id: org.id,
        integration_mode: "managed",
        issuer: "https://iam.teste.invalid",
      })
      .execute();
    alvo = await createSyntheticUser(org, `alvo-${org.id.slice(0, 6)}@c7.test`);
    admin = await createSyntheticUser(org, `adm-${org.id.slice(0, 6)}@c7.test`, "org_admin");
    await vincular(alvo.id);
    await vincular(admin.id);
  });

  afterAll(async () => {
    await iamAdmin.destroy();
    await deleteSyntheticOrg(org.id);
    rmSync(pepperDir, { recursive: true, force: true });
    await closeTestDbConnections();
  });

  beforeEach(async () => {
    await estado("CONTINGENCY");
    await m.deleteFrom("iam_temporary_access").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("iam_contingency_event").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("iam_refusal_ledger").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("notifications").where("organization_id", "=", org.id).execute();
    desde = (await sql<{ t: Date }>`select clock_timestamp() as t`.execute(m)).rows[0]!.t;
    await m.updateTable("users").set({ status: "ativo" }).where("id", "=", alvo.id).execute();
  });

  it("fora de contingência recusa (NORMAL, ANOMALY) e sonda available também", async () => {
    for (const fechado of ["NORMAL", "ANOMALY", "RECOVERING"]) {
      await estado(fechado);
      await recusa(liberar(), "GRANT_CONTINGENCY_CLOSED");
    }
    await estado("CONTINGENCY");
    await recusa(
      liberar({ probe: async () => ({ cls: "available", reason: "ok" }) }),
      "GRANT_CONTINGENCY_CLOSED",
    );
    await recusa(
      liberar({ probe: async () => ({ cls: "anomaly", reason: "pin" }) }),
      "GRANT_CONTINGENCY_CLOSED",
    );
  });

  it("recusa duradoura, conta inativa e alvo sem vínculo recusam (condição 5)", async () => {
    await m
      .insertInto("iam_refusal_ledger")
      .values({
        organization_id: org.id,
        local_user_id: alvo.id,
        external_id: randomUUID(),
        refusal_code: "person_suspended",
        identity_epoch: "9",
        event_id: randomUUID(),
      })
      .execute();
    await recusa(liberar(), "GRANT_TARGET_INVALID");
    await m.deleteFrom("iam_refusal_ledger").where("organization_id", "=", org.id).execute();
    await m.updateTable("users").set({ status: "inativo" }).where("id", "=", alvo.id).execute();
    await recusa(liberar(), "GRANT_TARGET_INVALID");
    const solto = await createSyntheticUser(org, `solto-${org.id.slice(0, 6)}@c7.test`);
    await recusa(liberar({ localUserId: solto.id }), "GRANT_TARGET_INVALID");
  });

  it("reason curta ou longa recusa (condição 6); tipo e UUID inválidos recusam", async () => {
    await recusa(liberar({ reason: "curto" }), "USAGE");
    await recusa(liberar({ reason: "x".repeat(501) }), "USAGE");
    await recusa(liberar({ reason: undefined }), "USAGE");
    await recusa(liberar({ grantType: "admin_total" }), "USAGE");
    await recusa(liberar({ localUserId: "nao-e-uuid" }), "USAGE");
  });

  it("sucesso: autor do SO, alerta crítico, auditoria, evento P06 e o código só como HMAC", async () => {
    const r = await liberar();
    expect(r.grantCode).toMatch(/^LIB-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(r.targetIsAdmin).toBe(false);
    const [linha] = await linhas();
    expect(linha).toMatchObject({
      id: r.grantId,
      local_user_id: alvo.id,
      grant_type: "mfa_waiver",
      granted_by_local_user_id: null,
      granted_by_os_operator: "operador-so",
      second_approver_local_user_id: null,
      target_is_admin: false,
      pepper_id: "p1",
    });
    expect(linha?.code_mac).not.toBeNull();
    expect(Buffer.from(linha!.code_mac!).toString("utf8")).not.toContain(r.grantCode);

    const evento = await m
      .selectFrom("iam_contingency_event")
      .select(["kind", "local_user_id", "identity_epoch"])
      .where("organization_id", "=", org.id)
      .execute();
    expect(evento).toEqual([{ kind: "grant_issued", local_user_id: alvo.id, identity_epoch: "3" }]);

    const auditoria = await m
      .selectFrom("audit_log")
      .select(["action", "actor_user_id", "actor_service", "changes"])
      .where("organization_id", "=", org.id)
      .where("action", "=", "cmiam.contingency.grant_issued_local")
      .where("created_at", ">=", desde)
      .execute();
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ actor_user_id: null, actor_service: "cmiam-cli" });
    expect(JSON.stringify(auditoria[0]!.changes)).toContain("operador-so");
    expect(JSON.stringify(auditoria)).not.toContain(r.grantCode);
    expect(JSON.stringify(auditoria)).not.toContain(r.grantCode.slice(4));

    const alertas = await m
      .selectFrom("notifications")
      .select(["user_id", "title", "body"])
      .where("organization_id", "=", org.id)
      .execute();
    expect(alertas.map((a) => a.user_id)).toEqual([admin.id]);
    expect(alertas[0]!.title).toContain("ALERTA CRÍTICO");
    expect(JSON.stringify(alertas)).not.toContain(r.grantCode);
  });

  it("alvo administrador sai sem segunda aprovação; no_credential também vale; DECLARED e SERVICE_REFUSED abrem", async () => {
    await estado("DECLARED");
    const r = await liberar({
      localUserId: admin.id,
      grantType: "no_credential",
      probe: async () => ({ cls: "anomaly", reason: "cert vencido" }),
    });
    expect(r.targetIsAdmin).toBe(true);
    const [linha] = await linhas();
    expect(linha).toMatchObject({
      target_is_admin: true,
      second_approver_local_user_id: null,
      approved_at: null,
      granted_by_os_operator: "operador-so",
      grant_type: "no_credential",
    });
    expect(linha!.code_mac).not.toBeNull();
    await estado("SERVICE_REFUSED");
    await liberar({ probe: async () => ({ cls: "service_refused", reason: "licenca" }) });
    expect(await linhas()).toHaveLength(2);
  });

  it("o CHECK de autor: nenhum autor, ou os dois, é recusado pelo banco", async () => {
    const base = {
      organization_id: org.id,
      local_user_id: alvo.id,
      grant_type: "mfa_waiver",
      target_is_admin: false,
      reason: MOTIVO,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      code_mac: Buffer.alloc(32, 1),
      pepper_id: "p1",
    };
    await expect(m.insertInto("iam_temporary_access").values(base).execute()).rejects.toThrow(
      /author_check/,
    );
    await expect(
      m
        .insertInto("iam_temporary_access")
        .values({
          ...base,
          granted_by_local_user_id: admin.id,
          granted_by_os_operator: "operador-so",
        })
        .execute(),
    ).rejects.toThrow(/author_check/);
  });
});
