import { createHash, randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { CmiamContingencyService } from "../../src/modules/cmiam-contingency/contingency.service.js";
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
 * Com a entrada só pelo CMIaM (`managed`), a sessão aberta com a senha local não se renova.
 * Mestre com janela de emergência, contingência, sessão do CMIaM e empresa fora de `managed`
 * continuam renovando. O CMIaM não é consultado na renovação (fora do ar, nada muda).
 */
const migrator = getMigratorDb();

describe("renovação de sessão x entrada só pelo CMIaM", () => {
  let modulo: TestingModule;
  let auth: AuthService;
  let org: SyntheticOrg;

  beforeAll(async () => {
    modulo = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuthModule],
    }).compile();
    auth = modulo.get(AuthService);
    org = await createSyntheticOrg("renovacao-gerida");
    await migrator
      .insertInto("iam_integration")
      .values({ organization_id: org.id, integration_mode: "managed" })
      .execute();
  });
  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await modulo.close();
    await closeTestDbConnections();
  });

  const modo = (integration_mode: string, emergency_window_until: string | null = null) =>
    migrator
      .updateTable("iam_integration")
      .set({ integration_mode, emergency_window_until })
      .where("organization_id", "=", org.id)
      .execute();
  const conta = () => createSyntheticUser(org, `${randomUUID().slice(0, 8)}@renovacao.test`);
  const vincular = (user: SyntheticUser, status: string) =>
    migrator
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: user.id,
        external_id: randomUUID(),
        status,
      })
      .execute();
  const sessao = async (
    user: SyntheticUser,
    extra: { cmiam_sid?: string; auth_method?: string } = {},
  ) => {
    const token = randomUUID();
    const { id } = await migrator
      .insertInto("user_sessions")
      .values({
        organization_id: org.id,
        user_id: user.id,
        refresh_token_hash: createHash("sha256").update(token).digest("hex"),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        cmiam_sid: extra.cmiam_sid ?? null,
        auth_method: extra.auth_method ?? null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { id, token };
  };
  const linha = (id: string) =>
    migrator
      .selectFrom("user_sessions")
      .select(["revoked_at", "revoked_reason"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  async function recusaEEncerra(user: SyntheticUser) {
    const s = await sessao(user);
    await expect(auth.refresh(s.token)).rejects.toMatchObject({ status: 401 });
    expect((await linha(s.id)).revoked_reason).toBe("anterior-ao-modo-gerido");
    const trilha = await migrator
      .selectFrom("audit_log")
      .select("action")
      .where("organization_id", "=", org.id)
      .where("action", "=", "auth.local.session_revoked_managed")
      .where("entity_id", "=", user.id)
      .execute();
    expect(trilha).toHaveLength(1);
  }

  it("conta sem vínculo: recusa, encerra e registra", async () => {
    await modo("managed");
    await recusaEEncerra(await conta());
  });

  it("vínculo que não está ativo: recusa, encerra e registra", async () => {
    await modo("managed");
    const user = await conta();
    await vincular(user, "frozen");
    await recusaEEncerra(user);
  });

  it("mestre com a janela de emergência aberta continua renovando", async () => {
    const mestre = await createSyntheticUser(org, "mestre@renovacao.test", "org_admin");
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", mestre.id)
      .execute();
    await modo("managed", new Date(Date.now() + 3_600_000).toISOString());
    const s = await sessao(mestre);
    await expect(auth.refresh(s.token)).resolves.toHaveProperty("refreshToken");
  });

  it("sessão de contingência continua renovando", async () => {
    await modo("managed");
    const contingencia = modulo.get(CmiamContingencyService, { strict: false });
    const podeRenovar = vi.spyOn(contingencia, "sessaoPodeRenovar").mockResolvedValue(true);
    const s = await sessao(await conta(), { auth_method: "cmiam_contingency" });
    await expect(auth.refresh(s.token)).resolves.toHaveProperty("refreshToken");
    podeRenovar.mockRestore();
  });

  it("sessão vinda do CMIaM, com vínculo ativo, continua renovando", async () => {
    await modo("managed");
    const user = await conta();
    await vincular(user, "active");
    const s = await sessao(user, { cmiam_sid: `sid-${randomUUID()}` });
    await expect(auth.refresh(s.token)).resolves.toHaveProperty("refreshToken");
  });

  it.each(["local", "preparing"])("empresa em %s continua renovando", async (nome) => {
    await modo(nome);
    const s = await sessao(await conta());
    await expect(auth.refresh(s.token)).resolves.toHaveProperty("refreshToken");
  });
});
