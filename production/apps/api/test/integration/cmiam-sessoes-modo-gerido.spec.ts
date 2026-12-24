import { randomUUID } from "node:crypto";
import { createDb, createPool, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setMode } from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { revogarSessoesLocaisDeContasGeridas } from "../../src/modules/cmiam-integration/managed-account.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";
import { virar } from "../helpers/virada.js";

/**
 * Revisão de segurança do login e da contingência, MÉDIO 2: a sessão LOCAL (sem `cmiam_sid`) que uma
 * conta tinha antes de virar gerida não pode sobreviver ao modo gerido (refresh de 30 dias).
 * `cmiam-integration set-mode managed` as revoga; a regra da conta MESTRE é a da janela de emergência.
 * (O `bootstrap-link` só roda em `preparing`, onde a conta ainda é local: nada a revogar ali. O vínculo
 * ativado depois, por R15, é provado em `cmiam-machine-routes.spec.ts`.)
 */
const migrator = getMigratorDb();
const OPERADOR = "teste-sessoes";

describe("sessões locais anteriores ao modo gerido", () => {
  let iamAdmin: Kysely<Database>;
  let org: SyntheticOrg;

  beforeAll(async () => {
    const url = process.env.IAM_ADMIN_DATABASE_URL;
    if (!url) throw new Error("IAM_ADMIN_DATABASE_URL ausente");
    iamAdmin = createDb(createPool(url, 3));
    org = await createSyntheticOrg("sessoes-gerido");
  });
  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await iamAdmin.destroy();
    await closeTestDbConnections();
  });

  const sessao = (userId: string, extra: { cmiam_sid?: string; auth_method?: string } = {}) =>
    migrator
      .insertInto("user_sessions")
      .values({
        organization_id: org.id,
        user_id: userId,
        refresh_token_hash: randomUUID(),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        cmiam_sid: extra.cmiam_sid ?? null,
        auth_method: extra.auth_method ?? null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
  const revogada = async (id: string) =>
    (
      await migrator
        .selectFrom("user_sessions")
        .select("revoked_at")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).revoked_at !== null;
  const vincular = (userId: string) =>
    migrator
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: userId,
        external_id: randomUUID(),
        status: "active",
      })
      .execute();
  const rodar = (userId?: string) =>
    withTenant(iamAdmin, { organizationId: org.id }, (trx) =>
      revogarSessoesLocaisDeContasGeridas(trx, org.id, userId),
    );

  it("set-mode managed derruba toda sessão local da organização (mestre incluso, janela fechada), com vínculo ou sem", async () => {
    const tag = randomUUID().slice(0, 6);
    const gerida = await createSyntheticUser(org, `g-${tag}@sessoes.test`);
    const mestre = await createSyntheticUser(org, `m-${tag}@sessoes.test`, "org_admin");
    const livre = await createSyntheticUser(org, `l-${tag}@sessoes.test`);
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", mestre.id)
      .execute();
    await vincular(gerida.id);
    await vincular(mestre.id);

    const sGerida = await sessao(gerida.id);
    const sGeridaCmiam = await sessao(gerida.id, { cmiam_sid: `sid-${tag}` });
    const sGeridaContingencia = await sessao(gerida.id, { auth_method: "cmiam_contingency" });
    const sMestre = await sessao(mestre.id);
    const sLivre = await sessao(livre.id);

    await setMode(iamAdmin, org.id, "preparing", OPERADOR);
    // Em `preparing` a conta ainda é local: nada cai (e o comando, que roda como `cmcrm_iam_admin`, funciona).
    expect(await revogada(sGerida.id)).toBe(false);
    await virar(iamAdmin, org, OPERADOR);

    expect(await revogada(sGerida.id)).toBe(true);
    expect(await revogada(sMestre.id)).toBe(true); // set-mode zera a janela: o mestre segue a regra dela
    expect(await revogada(sGeridaCmiam.id)).toBe(false); // sessão do login central
    expect(await revogada(sGeridaContingencia.id)).toBe(false); // sessão de contingência
    expect(await revogada(sLivre.id)).toBe(true); // sem vínculo também perde a senha local (decisão "a")
    const motivo = await migrator
      .selectFrom("user_sessions")
      .select("revoked_reason")
      .where("id", "=", sGerida.id)
      .executeTakeFirstOrThrow();
    expect(motivo.revoked_reason).toBe("anterior-ao-modo-gerido");
  });

  it("a conta mestre com a janela de emergência ABERTA mantém a sessão local; a das demais cai", async () => {
    const tag = randomUUID().slice(0, 6);
    // Um mestre por organização: o do teste anterior deixa de sê-lo.
    await migrator
      .updateTable("users")
      .set({ is_master_email: false })
      .where("organization_id", "=", org.id)
      .execute();
    const mestre = await createSyntheticUser(org, `mj-${tag}@sessoes.test`, "org_admin");
    const outra = await createSyntheticUser(org, `oj-${tag}@sessoes.test`);
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", mestre.id)
      .execute();
    await vincular(mestre.id);
    await vincular(outra.id);
    const sMestre = await sessao(mestre.id);
    const sOutra = await sessao(outra.id);

    await migrator
      .updateTable("iam_integration")
      .set({ emergency_window_until: new Date(Date.now() + 10 * 60_000).toISOString() })
      .where("organization_id", "=", org.id)
      .execute();
    expect((await rodar()).length).toBeGreaterThanOrEqual(1);
    expect(await revogada(sOutra.id)).toBe(true);
    expect(await revogada(sMestre.id)).toBe(false); // exceção prevista da janela

    await migrator
      .updateTable("iam_integration")
      .set({ emergency_window_until: null })
      .where("organization_id", "=", org.id)
      .execute();
    expect(await rodar(mestre.id)).toHaveLength(1); // janela fechada: a regra comum
    expect(await revogada(sMestre.id)).toBe(true);
  });

  it("fora de managed nada é revogado (a conta ainda é local)", async () => {
    const u = await createSyntheticUser(org, `f-${randomUUID().slice(0, 6)}@sessoes.test`);
    await vincular(u.id);
    const s = await sessao(u.id);
    await migrator
      .updateTable("iam_integration")
      .set({ integration_mode: "frozen" })
      .where("organization_id", "=", org.id)
      .execute();
    expect(await rodar()).toHaveLength(0);
    expect(await revogada(s.id)).toBe(false);
  });
});
