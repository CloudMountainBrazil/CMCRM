import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { sha256b64u, signJws, testing } from "@cmiam/product-sdk";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { CmiamContingencyModule } from "../../src/modules/cmiam-contingency/cmiam-contingency.module.js";
import {
  closeEmergencyWindow,
  openEmergencyWindow,
  setMode,
} from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import { ambienteDeContingencia } from "../helpers/virada.js";

/**
 * Decisão do dono de 23/12/2026: desligar no CMIaM corta também a senha local com o produto ainda em
 * `preparing` (CMIaM `docs/03-api-de-maquina.md` §4.1 "R06 em preparing"; `docs/01` §7.1).
 */
const migrator = getMigratorDb();
const OPERADOR = "teste-offboard-preparing";
const BASE = "/api/external/cmiam";
const SENHA = `Senha-Sintetica-${randomUUID()}`;

let app: NestFastifyApplication;
let auth: AuthService;
let iamAdmin: Kysely<Database>;
let org: SyntheticOrg;
let admin: SyntheticUser;
let membro: SyntheticUser;
let mestre: SyntheticUser;
const env = ambienteDeContingencia();
const externos = new Map<string, string>();
const chaves = new Map<string, ReturnType<typeof testing.generateEd25519>>();
let ip = 0;

async function maquina(
  classe: string,
  scope: string,
  method: "GET" | "POST" | "PATCH" | "PUT",
  target: string,
  payload: Record<string, unknown> = {},
  ator: SyntheticUser = admin,
) {
  const body =
    method === "GET" ? "" : JSON.stringify({ idempotency_key: `off-${randomUUID()}`, ...payload });
  const kp = chaves.get(classe)!;
  const iat = Math.floor(Date.now() / 1000);
  const token = signJws(
    { alg: "EdDSA", typ: "cmiam-machine+jwt", kid: kp.kid },
    {
      iss: "https://iam.teste.invalid",
      aud: "cmcrm",
      organization_id: org.id,
      iat,
      exp: iat + 60,
      jti: randomUUID(),
      contract_version: "1",
      scope,
      license_state: "active",
      htm: method,
      htp: target,
      body_sha256: sha256b64u(Buffer.from(body)),
      actor_machine: { system: "cmiam", component: "teste", trigger: "admin_action" },
      actor_human: { external_id: externos.get(ator.id) },
    },
    kp.privateKey,
  );
  const res = await app.inject({
    method,
    url: target,
    remoteAddress: `10.78.0.${(++ip % 250) + 1}`,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { payload: body } : {}),
  });
  return { status: res.statusCode, json: res.json() };
}

const rota = (user: SyntheticUser, sufixo = "") =>
  `${BASE}/users/${externos.get(user.id)}${sufixo}`;

/** O autor do pedido nunca é o próprio alvo (`SELF_ACTION_FORBIDDEN`). */
const outroQue = (user: SyntheticUser) => (user === admin ? mestre : admin);

const desligar = (user: SyntheticUser) =>
  maquina(
    "write",
    "users.offboard",
    "POST",
    rota(user, "/offboard"),
    { reason_code: "termination", handover: { target_local_user_id: null } },
    outroQue(user),
  );

const entrar = (user: SyntheticUser) => auth.login(user.email, SENHA);

/** Status de uma rota autenticada qualquer com o access token. */
const autenticado = async (token: string) =>
  (
    await app.inject({
      method: "GET",
      url: "/api/auth/password-policy",
      headers: { authorization: `Bearer ${token}` },
    })
  ).statusCode;

const conta = (user: SyntheticUser) =>
  migrator.selectFrom("users").select("status").where("id", "=", user.id).executeTakeFirstOrThrow();

beforeAll(async () => {
  const url = process.env.IAM_ADMIN_DATABASE_URL;
  if (!url) throw new Error("IAM_ADMIN_DATABASE_URL ausente");
  iamAdmin = createDb(createPool(url, 3));
  process.env.CMIAM_CONTINGENCY_PEPPER_FILE = env.CMIAM_CONTINGENCY_PEPPER_FILE;
  org = await createSyntheticOrg("offprep");
  admin = await createSyntheticUser(org, `admin-${org.id}@off.test`, "org_admin");
  membro = await createSyntheticUser(org, `membro-${org.id}@off.test`);
  mestre = await createSyntheticUser(org, `mestre-${org.id}@off.test`, "org_admin");
  await migrator
    .updateTable("users")
    .set({ password_hash: await hashPassword(SENHA) })
    .where("organization_id", "=", org.id)
    .execute();
  await migrator
    .updateTable("users")
    .set({ is_master_email: true })
    .where("id", "=", mestre.id)
    .execute();
  await setMode(iamAdmin, org.id, "preparing", OPERADOR, { issuer: "https://iam.teste.invalid" });
  for (const user of [admin, membro, mestre]) {
    externos.set(user.id, randomUUID());
    await migrator
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: user.id,
        external_id: externos.get(user.id)!,
        status: "active",
      })
      .execute();
  }
  for (const cls of ["read", "write", "admin"]) {
    const kp = testing.generateEd25519(`off-${cls}-${org.id.slice(0, 8)}`);
    chaves.set(cls, kp);
    await migrator
      .insertInto("iam_machine_key")
      .values({
        organization_id: org.id,
        kid: kp.kid,
        key_class: cls,
        public_key: kp.publicJwk.x,
        not_before: new Date(Date.now() - 3_600_000).toISOString(),
        not_after: new Date(Date.now() + 3_600_000).toISOString(),
        added_by: "teste",
      })
      .execute();
  }
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      DbModule,
      AuthModule,
      CmiamContingencyModule,
      CmiamIntegrationModule,
    ],
  })
    .overrideProvider(CMIAM_JWKS_INVALIDATION)
    .useValue({ invalidate: vi.fn() })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
    rawBody: true,
  });
  app.setGlobalPrefix("api");
  const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
  app.useGlobalFilters(new AllExceptionsFilter(logger as never));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  auth = app.get(AuthService, { strict: false });
});

afterAll(async () => {
  await app.close();
  await deleteSyntheticOrg(org.id);
  await iamAdmin.destroy();
  await closeTestDbConnections();
});

describe("desligamento (R06) com o produto em preparing", () => {
  it("R01 anuncia offboard_preparing", async () => {
    const r = await maquina("read", "state.read", "GET", `${BASE}/meta`);
    expect(r.json.result.accepted_features).toEqual([
      "identity",
      "contingency_preparing",
      "offboard_preparing",
      "first_admin",
    ]);
  });

  it("R03 e R04 continuam recusados em preparing", async () => {
    const r03 = await maquina("write", "users.update", "PATCH", rota(membro), {
      changes: { name: "Outro" },
    });
    expect(r03.json.error.code).toBe("INTEGRATION_NOT_MANAGED");
    const r04 = await maquina("write", "users.assign", "PUT", rota(membro, "/assignment"), {
      profile: null,
      team: null,
    });
    expect(r04.json.error.code).toBe("INTEGRATION_NOT_MANAGED");
  });

  it("conta mestre ativa: a janela de emergência não existe em preparing", async () => {
    await expect(openEmergencyWindow(iamAdmin, org.id, 10, OPERADOR)).rejects.toThrow(/managed/);
    await expect(entrar(mestre)).resolves.toHaveProperty("accessToken");
  });

  it("desliga: conta inativa, sessão aberta cai e a senha certa não entra mais", async () => {
    const sessao = await entrar(membro);
    expect(await autenticado(sessao.accessToken)).toBe(200);
    const r = await desligar(membro);
    expect(r.status).toBe(200);
    expect(r.json.result.account_status).toBe("inactive");
    expect((await conta(membro)).status).toBe("inativo");
    expect([401, 403]).toContain(await autenticado(sessao.accessToken));
    await expect(auth.refresh(sessao.refreshToken)).rejects.toThrow();
    await expect(entrar(membro)).rejects.toThrow();
  });

  it("conta mestre: fica, perde a sessão e a senha só entra com a janela de emergência", async () => {
    const sessao = await entrar(mestre);
    const r = await desligar(mestre);
    expect(r.status).toBe(200);
    expect(r.json.result).toMatchObject({ account_status: "unchanged", master_retained: true });
    expect((await conta(mestre)).status).toBe("ativo");
    expect([401, 403]).toContain(await autenticado(sessao.accessToken));
    await expect(auth.refresh(sessao.refreshToken)).rejects.toThrow();
    await expect(entrar(mestre)).rejects.toThrow();

    await openEmergencyWindow(iamAdmin, org.id, 10, OPERADOR);
    await expect(entrar(mestre)).resolves.toHaveProperty("accessToken");
    await closeEmergencyWindow(iamAdmin, org.id, OPERADOR);
    await expect(entrar(mestre)).rejects.toThrow();
  });

  it("o mestre desligado não conta como o outro administrador que pode entrar", async () => {
    const r = await desligar(admin);
    expect(r.json.error.code).toBe("LAST_ADMIN_PROTECTED");
    expect((await conta(admin)).status).toBe("ativo");
  });

  it("depois da troca do titular, o R06 repetido inativa e a reativação local volta a valer", async () => {
    await migrator
      .updateTable("users")
      .set({ is_master_email: false })
      .where("id", "=", mestre.id)
      .execute();
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", admin.id)
      .execute();
    // Deixar de ser o titular não devolve o acesso a quem foi desligado.
    await expect(entrar(mestre)).rejects.toThrow();
    const r = await desligar(mestre);
    expect(r.json.result.account_status).toBe("inactive");
    await migrator
      .updateTable("users")
      .set({ status: "ativo", deactivated_at: null, deactivation_reason: null })
      .where("id", "=", mestre.id)
      .execute();
    await expect(entrar(mestre)).resolves.toHaveProperty("accessToken");
  });

  it("R03 status active em managed devolve o acesso do titular desligado", async () => {
    // `admin` é o titular agora: o R06 o mantém e marca.
    expect((await desligar(admin)).json.result.master_retained).toBe(true);
    await expect(entrar(admin)).rejects.toThrow();
    const modo = (integration_mode: "managed" | "preparing") =>
      migrator
        .updateTable("iam_integration")
        .set({ integration_mode })
        .where("organization_id", "=", org.id)
        .execute();
    await modo("managed");
    const semOrigem = await maquina(
      "write",
      "users.update",
      "PATCH",
      rota(admin),
      { changes: { status: "active" } },
      mestre,
    );
    expect(semOrigem.json.result.outcome).toBe("unchanged");
    await modo("preparing");
    await expect(entrar(admin)).rejects.toThrow();
    await modo("managed");
    const r = await maquina(
      "write",
      "users.update",
      "PATCH",
      rota(admin),
      { changes: { status: "active" }, reactivation_origin: "installation_admin" },
      mestre,
    );
    expect(r.json.result).toMatchObject({ outcome: "updated", changed_fields: ["status"] });
    await modo("preparing");
    await expect(entrar(admin)).resolves.toHaveProperty("accessToken");
  });
});
