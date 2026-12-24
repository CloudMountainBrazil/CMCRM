import { generateKeyPairSync } from "node:crypto";
import { createDb, createPool, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CmiamCommandError,
  addKey,
  bootstrapLink,
  closeEmergencyWindow,
  getStatus,
  openEmergencyWindow,
  revokeKey,
  setMode,
} from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { readIntegrationMode } from "../../src/modules/cmiam-integration/integration-mode.js";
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
import { virar } from "../helpers/virada.js";

/**
 * F3 do CMIaM, onda 1 — a base de integração (migration 0123) e o comando local `cmiam-integration`.
 *
 * Cobre o que a base promete:
 *  - em `local` (sem linha) NADA muda: o modo lê `local` e nenhuma tabela `iam_*` tem linha;
 *  - `cmcrm_app` não grava em `iam_integration` nem em `iam_machine_key`, e a role do comando
 *    (`cmcrm_iam_admin`) grava só no próprio tenant (critérios 17 e 19 do doc 04 §15);
 *  - as transições de modo e seus efeitos sobre as chaves (doc 03 §4);
 *  - chave: só pública, por classe, no máximo duas válidas, `public_key` única no banco;
 *  - `bootstrap-link` só em `preparing`, só para administrador ativo, idempotente;
 *  - janela de emergência só em `managed`, até 30 min, com linha crítica na auditoria.
 */

/** JWK pública Ed25519 nova, no formato que `cmiam-admin client register` imprime. */
function novaJwk(kid: string): { kty: string; crv: string; x: string; kid: string } {
  const { publicKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string };
  return { ...jwk, kid };
}

const OPERADOR = "operador-de-teste";
const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const UUID_C = "33333333-3333-4333-8333-333333333333";

async function recusa(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
    expect.unreachable(`deveria ter recusado com ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(CmiamCommandError);
    expect((err as CmiamCommandError).code).toBe(code);
  }
}

describe("CMIaM F3 onda 1: base de integração e comando local", () => {
  let iamAdmin: Kysely<Database>;
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let admin: SyntheticUser;
  let membro: SyntheticUser;

  beforeAll(async () => {
    const url = process.env.IAM_ADMIN_DATABASE_URL;
    if (!url)
      throw new Error("IAM_ADMIN_DATABASE_URL ausente — packages/db/.env.test desatualizado");
    iamAdmin = createDb(createPool(url, 3));
    org = await createSyntheticOrg("cmiam-base");
    outra = await createSyntheticOrg("cmiam-base-outra");
    admin = await createSyntheticUser(org, "admin@cmiam-base.test", "org_admin");
    membro = await createSyntheticUser(org, "membro@cmiam-base.test", "member");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await iamAdmin.destroy();
    await closeTestDbConnections();
  });

  it("modo `local` por padrão: sem linha o modo é local e nenhuma tabela iam_* tem dado", async () => {
    expect(await readIntegrationMode(getAppDb(), org.id)).toBe("local");
    for (const tabela of [
      "iam_integration",
      "iam_account_link",
      "iam_machine_key",
      "iam_machine_jti",
      "iam_applied_operation",
    ] as const) {
      const linhas = await getMigratorDb()
        .selectFrom(tabela)
        .select("organization_id")
        .where("organization_id", "=", org.id)
        .execute();
      expect(linhas, tabela).toHaveLength(0);
    }
  });

  it("critério 19: cmcrm_app não grava em iam_integration nem em iam_machine_key", async () => {
    await expect(
      withTenant(getAppDb(), { organizationId: org.id }, (trx) =>
        trx
          .insertInto("iam_integration")
          .values({ organization_id: org.id, integration_mode: "managed" })
          .execute(),
      ),
    ).rejects.toThrow(/permission denied/);

    await expect(
      withTenant(getAppDb(), { organizationId: org.id }, (trx) =>
        trx
          .insertInto("iam_machine_key")
          .values({
            organization_id: org.id,
            kid: "k-app",
            key_class: "read",
            public_key: novaJwk("x").x,
            not_before: new Date().toISOString(),
            not_after: new Date(Date.now() + 86_400_000).toISOString(),
            added_by: "app",
          })
          .execute(),
      ),
    ).rejects.toThrow(/permission denied/);

    await expect(
      withTenant(getAppDb(), { organizationId: org.id }, (trx) =>
        trx.updateTable("iam_integration").set({ integration_mode: "managed" }).execute(),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("transições: só as do doc 03 §4; local não vai direto a managed", async () => {
    await recusa(setMode(iamAdmin, org.id, "managed", OPERADOR), "TRANSITION");
    await recusa(setMode(iamAdmin, org.id, "frozen", OPERADOR), "TRANSITION");
    await recusa(setMode(iamAdmin, org.id, "local", OPERADOR), "TRANSITION"); // já está
    await recusa(setMode(iamAdmin, org.id, "qualquer", OPERADOR), "USAGE");
    expect(await readIntegrationMode(getAppDb(), org.id)).toBe("local");
  });

  it("local: chave não se cadastra (sem integração, sem chaves)", async () => {
    await recusa(
      addKey(iamAdmin, org.id, { keyClass: "read", jwk: novaJwk("k-local") }, OPERADOR),
      "MODE",
    );
  });

  it("critério 17: isolamento por organização em iam_integration e iam_machine_key", async () => {
    await setMode(iamAdmin, org.id, "preparing", OPERADOR);
    await addKey(iamAdmin, org.id, { keyClass: "read", jwk: novaJwk("k-iso") }, OPERADOR);

    // O contexto da outra organização não enxerga nada do que foi gravado na primeira.
    expect(await readIntegrationMode(getAppDb(), outra.id)).toBe("local");
    const vistaPorOutra = await withTenant(
      getAppDb(),
      { organizationId: outra.id },
      async (trx) => ({
        integracao: await trx.selectFrom("iam_integration").selectAll().execute(),
        chaves: await trx.selectFrom("iam_machine_key").selectAll().execute(),
      }),
    );
    expect(vistaPorOutra.integracao).toHaveLength(0);
    expect(vistaPorOutra.chaves).toHaveLength(0);

    // E a role do comando, com o contexto de uma organização, não grava linha de outra.
    await expect(
      withTenant(iamAdmin, { organizationId: org.id }, (trx) =>
        trx
          .insertInto("iam_integration")
          .values({ organization_id: outra.id, integration_mode: "preparing" })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);

    await setMode(iamAdmin, org.id, "local", OPERADOR); // volta, revogando
  });

  it("preparing → local revoga todas; frozen → preparing revoga as que sobraram (chaves novas)", async () => {
    await setMode(iamAdmin, org.id, "preparing", OPERADOR);
    const k1 = novaJwk("k-ciclo-read");
    const k2 = novaJwk("k-ciclo-write");
    await addKey(iamAdmin, org.id, { keyClass: "read", jwk: k1 }, OPERADOR);
    await addKey(iamAdmin, org.id, { keyClass: "write", jwk: k2 }, OPERADOR);

    const voltou = await setMode(iamAdmin, org.id, "local", OPERADOR);
    expect(voltou.revokedKeys.sort()).toEqual(["k-ciclo-read", "k-ciclo-write"]);

    // A mesma chave pública não volta depois de revogada: "voltar a preparing exige chaves novas".
    await setMode(iamAdmin, org.id, "preparing", OPERADOR);
    await recusa(
      addKey(iamAdmin, org.id, { keyClass: "read", jwk: { ...k1, kid: "outro" } }, OPERADOR),
      "KEY_CONFLICT",
    );

    await addKey(iamAdmin, org.id, { keyClass: "read", jwk: novaJwk("k-ciclo-read-2") }, OPERADOR);
    await addKey(
      iamAdmin,
      org.id,
      { keyClass: "write", jwk: novaJwk("k-ciclo-write-2") },
      OPERADOR,
    );
    await addKey(
      iamAdmin,
      org.id,
      { keyClass: "admin", jwk: novaJwk("k-ciclo-admin-2") },
      OPERADOR,
    );
    await addKey(
      iamAdmin,
      org.id,
      { keyClass: "contingency", jwk: novaJwk("k-ciclo-cont-2") },
      OPERADOR,
    );
    await virar(iamAdmin, org, OPERADOR);

    // managed → frozen: write, admin e contingency caem; a read fica (abre só R01).
    const congelou = await setMode(iamAdmin, org.id, "frozen", OPERADOR);
    expect(congelou.revokedKeys.sort()).toEqual([
      "k-ciclo-admin-2",
      "k-ciclo-cont-2",
      "k-ciclo-write-2",
    ]);
    const status = await getStatus(iamAdmin, org.id, OPERADOR);
    const vivas = status.keys
      .filter((k) => !k.revokedAt && k.notAfter > new Date())
      .map((k) => k.kid);
    expect(vivas).toEqual(["k-ciclo-read-2"]);

    // frozen não aceita chave nova; religar passa por preparing e revoga a read que sobrou.
    await recusa(
      addKey(iamAdmin, org.id, { keyClass: "read", jwk: novaJwk("k-frozen") }, OPERADOR),
      "MODE",
    );
    const religou = await setMode(iamAdmin, org.id, "preparing", OPERADOR);
    expect(religou.revokedKeys).toEqual(["k-ciclo-read-2"]);
    await setMode(iamAdmin, org.id, "local", OPERADOR);
  });

  it("chave: só a pública, classe válida, no máximo duas válidas por classe, public_key única no banco", async () => {
    await setMode(iamAdmin, org.id, "preparing", OPERADOR);

    await recusa(
      addKey(
        iamAdmin,
        org.id,
        { keyClass: "read", jwk: { ...novaJwk("k-d"), d: "segredo" } },
        OPERADOR,
      ),
      "USAGE",
    );
    await recusa(
      addKey(iamAdmin, org.id, { keyClass: "root", jwk: novaJwk("k-classe") }, OPERADOR),
      "USAGE",
    );
    await recusa(
      addKey(
        iamAdmin,
        org.id,
        { keyClass: "read", jwk: { ...novaJwk("k-x"), x: "curto" } },
        OPERADOR,
      ),
      "USAGE",
    );

    await addKey(iamAdmin, org.id, { keyClass: "admin", jwk: novaJwk("k-adm-1") }, OPERADOR);
    const repetida = novaJwk("k-adm-2");
    await addKey(iamAdmin, org.id, { keyClass: "admin", jwk: repetida }, OPERADOR);
    await recusa(
      addKey(iamAdmin, org.id, { keyClass: "admin", jwk: novaJwk("k-adm-3") }, OPERADOR),
      "KEY_LIMIT",
    );

    // revogar uma libera o lugar (rotação)
    expect(await revokeKey(iamAdmin, org.id, "k-adm-1", OPERADOR)).toEqual({
      kid: "k-adm-1",
      alreadyRevoked: false,
    });
    expect((await revokeKey(iamAdmin, org.id, "k-adm-1", OPERADOR)).alreadyRevoked).toBe(true);
    await recusa(revokeKey(iamAdmin, org.id, "inexistente", OPERADOR), "NOT_FOUND");
    await addKey(iamAdmin, org.id, { keyClass: "admin", jwk: novaJwk("k-adm-3") }, OPERADOR);

    // a mesma chave pública não vale em dois escopos
    await setMode(iamAdmin, outra.id, "preparing", OPERADOR);
    await recusa(
      addKey(
        iamAdmin,
        outra.id,
        { keyClass: "admin", jwk: { ...repetida, kid: "k-outra-org" } },
        OPERADOR,
      ),
      "KEY_CONFLICT",
    );
    await setMode(iamAdmin, outra.id, "local", OPERADOR);
  });

  it("bootstrap-link: só em preparing, só administrador ativo, idempotente, sem conflito parcial", async () => {
    await setMode(iamAdmin, org.id, "local", OPERADOR); // o teste anterior deixou em preparing

    const entrada = { accountLinkId: UUID_A, externalId: UUID_B, localUserId: admin.id };
    await recusa(bootstrapLink(iamAdmin, org.id, entrada, OPERADOR), "MODE");

    await setMode(iamAdmin, org.id, "preparing", OPERADOR);
    await recusa(
      bootstrapLink(iamAdmin, org.id, { ...entrada, localUserId: membro.id }, OPERADOR),
      "NOT_ADMIN",
    );
    await recusa(
      bootstrapLink(iamAdmin, org.id, { ...entrada, localUserId: UUID_C }, OPERADOR),
      "NOT_FOUND",
    );
    await recusa(
      bootstrapLink(iamAdmin, org.id, { ...entrada, externalId: "nao-e-uuid" }, OPERADOR),
      "USAGE",
    );

    expect(await bootstrapLink(iamAdmin, org.id, entrada, OPERADOR)).toEqual({
      outcome: "created",
    });
    expect(await bootstrapLink(iamAdmin, org.id, entrada, OPERADOR)).toEqual({
      outcome: "unchanged",
    });
    await recusa(
      bootstrapLink(iamAdmin, org.id, { ...entrada, externalId: UUID_C }, OPERADOR),
      "LINK_CONFLICT",
    );

    const linhas = await getMigratorDb()
      .selectFrom("iam_account_link")
      .select(["status", "external_id", "local_user_id"])
      .where("organization_id", "=", org.id)
      // A virada de um teste anterior deixa o vínculo da conta mestre: aqui interessa só o deste admin.
      .where((eb) => eb.or([eb("external_id", "=", UUID_B), eb("local_user_id", "=", admin.id)]))
      .execute();
    expect(linhas).toEqual([{ status: "active", external_id: UUID_B, local_user_id: admin.id }]);
    // `users` não ganhou coluna nem foi tocada: o vínculo é lateral.
    const conta = await getMigratorDb()
      .selectFrom("users")
      .select(["id", "status"])
      .where("id", "=", admin.id)
      .executeTakeFirst();
    expect(conta?.id).toBe(admin.id);
  });

  it("janela de emergência: só em managed, 1 a 30 min, e fica na auditoria como crítica", async () => {
    await recusa(openEmergencyWindow(iamAdmin, org.id, 10, OPERADOR), "MODE"); // está em preparing
    await virar(iamAdmin, org, OPERADOR);
    await recusa(openEmergencyWindow(iamAdmin, org.id, 31, OPERADOR), "USAGE");
    await recusa(openEmergencyWindow(iamAdmin, org.id, 0, OPERADOR), "USAGE");

    const { until } = await openEmergencyWindow(iamAdmin, org.id, 30, OPERADOR);
    const folga = until.getTime() - Date.now();
    expect(folga).toBeGreaterThan(29 * 60_000);
    expect(folga).toBeLessThanOrEqual(30 * 60_000);
    expect((await getStatus(iamAdmin, org.id, OPERADOR)).emergencyWindowUntil).toBeTruthy();

    expect((await closeEmergencyWindow(iamAdmin, org.id, OPERADOR)).wasOpen).toBe(true);
    expect((await closeEmergencyWindow(iamAdmin, org.id, OPERADOR)).wasOpen).toBe(false);

    // Sair de managed apaga a janela mesmo aberta.
    await openEmergencyWindow(iamAdmin, org.id, 5, OPERADOR);
    await setMode(iamAdmin, org.id, "frozen", OPERADOR);
    expect((await getStatus(iamAdmin, org.id, OPERADOR)).emergencyWindowUntil).toBeNull();

    const alerta = await getMigratorDb()
      .selectFrom("audit_log")
      .select(["actor_service", "changes"])
      .where("organization_id", "=", org.id)
      .where("action", "=", "iam.emergency_window_opened")
      .execute();
    expect(alerta.length).toBeGreaterThanOrEqual(2);
    for (const linha of alerta) {
      expect(linha.actor_service).toBe("cmiam-cli");
      expect(linha.changes).toMatchObject({ severity: "critical", os_operator: OPERADOR });
    }
  });

  it("toda ação do comando deixa linha de auditoria com o operador, sem chave nem segredo", async () => {
    const acoes = await getMigratorDb()
      .selectFrom("audit_log")
      .select(["action", "actor_service", "changes"])
      .where("organization_id", "=", org.id)
      .where("action", "like", "iam.%")
      .execute();
    const nomes = new Set(acoes.map((a) => a.action));
    for (const esperado of [
      "iam.mode_changed",
      "iam.machine_key_added",
      "iam.machine_key_revoked",
      "iam.bootstrap_link",
      "iam.emergency_window_opened",
      "iam.emergency_window_closed",
    ]) {
      expect(nomes, esperado).toContain(esperado);
    }
    for (const a of acoes) {
      expect(a.actor_service).toBe("cmiam-cli");
      expect((a.changes as { os_operator?: string }).os_operator).toBe(OPERADOR);
      expect(JSON.stringify(a.changes)).not.toMatch(/"x"|"d"|public_key/);
    }
  });
});
