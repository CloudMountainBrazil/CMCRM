import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { sql } from "kysely";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ERROR_CATALOG, sha256b64u, signJws, testing, type ErrorCode } from "@cmiam/product-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import { CmiamProductEventsService } from "../../src/modules/cmiam-integration/cmiam-product-events.service.js";
import { CmiamOidcService } from "../../src/modules/cmiam-login/cmiam-oidc.service.js";
import { USER_AUDIT_PURGER } from "../../src/modules/users-teams/user-audit-purger.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F4 do CMIaM, C5 — R19 (eliminação), P07 (`local_deactivation` e `local_erasure` no
 * `iam_event_outbox`, na mesma transação do efeito) e o drenador que entrega ao CMIaM simulado.
 * Vetores: CMIaM `docs/03-api-de-maquina.md` (R19, P07, §6, regra 3 e regra 4 do plano F4).
 */
const migrator = getMigratorDb();
const BASE = "/api/external/cmiam";
const purge = vi.fn(async (_org: string, _user: string) => ({ auditEntriesDeleted: 3 }));
let app: NestFastifyApplication;
let users: UsersTeamsService;
let events: CmiamProductEventsService;
let oidcFake: { client: () => unknown };
const orgs: string[] = [];

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

interface Ctx {
  org: SyntheticOrg;
  write: ReturnType<typeof testing.generateEd25519>;
  admin: SyntheticUser;
  adminExternal: string;
}

async function link(organizationId: string, userId: string, external: string) {
  await migrator
    .insertInto("iam_account_link")
    .values({
      organization_id: organizationId,
      account_link_id: randomUUID(),
      local_user_id: userId,
      external_id: external,
      status: "active",
    })
    .execute();
}

async function setupOrg(label: string): Promise<Ctx> {
  const org = await createSyntheticOrg(label);
  orgs.push(org.id);
  await migrator
    .insertInto("iam_integration")
    .values({
      organization_id: org.id,
      integration_mode: "managed",
      issuer: "https://iam.teste.invalid",
    })
    .execute();
  const write = testing.generateEd25519(`maq-write-${org.id.slice(0, 8)}`);
  await migrator
    .insertInto("iam_machine_key")
    .values({
      organization_id: org.id,
      kid: write.kid,
      key_class: "admin",
      public_key: write.publicJwk.x,
      not_before: new Date(Date.now() - 3_600_000).toISOString(),
      not_after: new Date(Date.now() + 3_600_000).toISOString(),
      added_by: "teste",
    })
    .execute();
  const tag = org.id.slice(0, 6);
  const admin = await createSyntheticUser(org, `admin-${tag}@teste.invalid`, "org_admin");
  const adminExternal = randomUUID();
  await link(org.id, admin.id, adminExternal);
  return { org, write, admin, adminExternal };
}

/**
 * Em `managed` a conta vinculada não se desativa nem se remove no produto (409, `crm-l14.spec.ts`);
 * o núcleo local com vínculo se exercita em `frozen`, onde as telas locais voltam.
 */
async function definirModo(ctx: Ctx, modo: "managed" | "frozen") {
  await migrator
    .updateTable("iam_integration")
    .set({ integration_mode: modo })
    .where("organization_id", "=", ctx.org.id)
    .execute();
}

let keySeq = 0;
const nextKey = () => `erase-chave-de-teste-${String(++keySeq).padStart(8, "0")}`;

async function erase(ctx: Ctx, external: string, extra: { key?: string; human?: string } = {}) {
  const target = `${BASE}/users/${external}/erase`;
  const body = JSON.stringify({ idempotency_key: extra.key ?? nextKey() });
  const iat = Math.floor(Date.now() / 1000);
  const token = signJws(
    { alg: "EdDSA", typ: "cmiam-machine+jwt", kid: ctx.write.kid },
    {
      iss: "https://iam.teste.invalid",
      aud: "cmcrm",
      organization_id: ctx.org.id,
      iat,
      exp: iat + 60,
      jti: randomUUID(),
      contract_version: "1",
      scope: "users.erase",
      license_state: "active",
      htm: "POST",
      htp: target,
      body_sha256: sha256b64u(Buffer.from(body)),
      actor_machine: { system: "cmiam", component: "teste", trigger: "admin_action" },
      actor_human: { external_id: extra.human ?? ctx.adminExternal },
    },
    ctx.write.privateKey,
  );
  const res = await app.inject({
    method: "POST",
    url: target,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    payload: body,
  });
  return { res, json: res.json() };
}

function expectError(
  r: { res: { statusCode: number }; json: { error: { code: string } } },
  code: ErrorCode,
) {
  expect(r.json.error.code).toBe(code);
  expect(r.res.statusCode).toBe(ERROR_CATALOG[code].http);
}

const userRow = (id: string) =>
  migrator.selectFrom("users").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
const linkCount = (userId: string) =>
  migrator
    .selectFrom("iam_account_link")
    .select("local_user_id")
    .where("local_user_id", "=", userId)
    .execute()
    .then((r) => r.length);
const outbox = (orgId: string, type?: string) => {
  let q = migrator.selectFrom("iam_event_outbox").selectAll().where("organization_id", "=", orgId);
  if (type) q = q.where("event_type", "=", type);
  return q.orderBy("occurred_at").execute();
};

/** Conta ligada, com senha antiga, verificador de contingência e uma sessão aberta. */
async function linkedMember(ctx: Ctx, label: string, role: "org_admin" | "member" = "member") {
  const user = await createSyntheticUser(
    ctx.org,
    `${label}-${ctx.org.id.slice(0, 6)}@teste.invalid`,
    role,
  );
  const external = randomUUID();
  await link(ctx.org.id, user.id, external);
  await migrator
    .updateTable("users")
    .set({ password_hash: "hash-de-teste", name: `Nome ${label}`, phone: "11999990000" })
    .where("id", "=", user.id)
    .execute();
  await migrator
    .insertInto("password_history")
    .values({ organization_id: ctx.org.id, user_id: user.id, password_hash: "antigo" })
    .execute();
  await migrator
    .insertInto("iam_contingency_credential")
    .values({
      organization_id: ctx.org.id,
      local_user_id: user.id,
      alg: "scrypt-n17-r8-p1-v1",
      salt: Buffer.from("sal"),
      verifier_mac: Buffer.from("mac"),
      pepper_id: "p1",
      identity_epoch: 1,
      issued_at: new Date(Date.now() - 1000).toISOString(),
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    })
    .execute();
  const sessionId = randomUUID();
  await migrator
    .insertInto("user_sessions")
    .values({
      id: sessionId,
      organization_id: ctx.org.id,
      user_id: user.id,
      refresh_token_hash: randomUUID(),
      expires_at: "2027-01-01T00:00:00.000Z",
    })
    .execute();
  return { user, external, sessionId };
}
const session = (id: string) =>
  migrator
    .selectFrom("user_sessions")
    .select(["revoked_at", "ip", "user_agent"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();

beforeAll(async () => {
  oidcFake = { client: () => null };
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      DbModule,
      AuthModule,
      CmiamIntegrationModule,
      UsersTeamsModule,
    ],
  })
    .overrideProvider(CMIAM_JWKS_INVALIDATION)
    .useValue({ invalidate: vi.fn() })
    .overrideProvider(USER_AUDIT_PURGER)
    .useValue({ purge })
    .overrideProvider(CmiamOidcService)
    .useValue({ client: () => oidcFake.client(), config: () => null, organizacao: () => null })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
    rawBody: true,
  });
  app.setGlobalPrefix("api");
  const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
  app.useGlobalFilters(new AllExceptionsFilter(logger as never));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  users = moduleRef.get(UsersTeamsService);
  events = moduleRef.get(CmiamProductEventsService);
});

describe("R19 — eliminação de dados pessoais (aceite 1)", () => {
  it("apaga iam_*, credencial e trilha; revoga sessões; repetir (mesma chave ou outra) é unchanged", async () => {
    const ctx = await setupOrg("c5-r19");
    const t = await linkedMember(ctx, "alvo");
    purge.mockClear();
    const linkRow = await migrator
      .selectFrom("iam_account_link")
      .select("account_link_id")
      .where("local_user_id", "=", t.user.id)
      .executeTakeFirstOrThrow();
    // SEC-2, achado 5: IP e user-agent da sessão são dado pessoal e saem com a eliminação.
    await migrator
      .updateTable("user_sessions")
      .set({ ip: ["10", "9", "8", "7"].join("."), user_agent: "Agente-do-Titular/1.0" })
      .where("user_id", "=", t.user.id)
      .execute();

    const key = nextKey();
    const r = await erase(ctx, t.external, { key });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result).toMatchObject({ outcome: "erased", local_user_id: t.user.id });

    expect(await userRow(t.user.id)).toMatchObject({
      status: "removido",
      name: "Usuário removido",
      email: `removido+${t.user.id}@cmcrm.invalid`,
      phone: null,
      password_hash: null,
    });
    expect(await linkCount(t.user.id)).toBe(0);
    expect(
      await migrator
        .selectFrom("iam_contingency_credential")
        .select("local_user_id")
        .where("local_user_id", "=", t.user.id)
        .execute(),
    ).toHaveLength(0);
    expect(
      await migrator
        .selectFrom("password_history")
        .select("id")
        .where("user_id", "=", t.user.id)
        .execute(),
    ).toHaveLength(0);
    expect((await session(t.sessionId)).revoked_at).not.toBeNull();
    expect(await session(t.sessionId)).toMatchObject({ ip: null, user_agent: null });
    // trilha completa do titular, depois do commit: `entity_id = local_user_id`, o que o cita em
    // `changes`, o vínculo que saiu — e só a auditoria do próprio R19 fica
    expect(purge).toHaveBeenCalledWith(ctx.org.id, t.user.id, {
      accountLinkId: linkRow.account_link_id,
      externalId: t.external,
      keepActions: ["cmiam.user.erase"],
    });
    // a eliminação veio do CMIaM: não há `local_erasure` de volta
    expect(await outbox(ctx.org.id, "local_erasure")).toHaveLength(0);

    // mesma chave: o resultado gravado; outra chave: o vínculo já saiu, e ainda assim `unchanged`
    const same = await erase(ctx, t.external, { key });
    expect(same.res.statusCode).toBe(200);
    expect(same.json.result).toMatchObject({ outcome: "erased" });
    const again = await erase(ctx, t.external);
    expect(again.res.statusCode).toBe(200);
    expect(again.json.result).toMatchObject({ outcome: "unchanged", local_user_id: t.user.id });
    expect(purge).toHaveBeenCalledTimes(2); // mesma chave = resultado gravado; só a chave nova passa pelo núcleo
  });

  it("recusa a conta mestre (MASTER_EMAIL_PROTECTED) sem mudar nada, nem as sessões", async () => {
    const ctx = await setupOrg("c5-mestre");
    const master = await linkedMember(ctx, "mestre", "org_admin");
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", master.user.id)
      .execute();
    const r = await erase(ctx, master.external);
    expectError(r, "MASTER_EMAIL_PROTECTED");
    expect(await userRow(master.user.id)).toMatchObject({
      status: "ativo",
      password_hash: "hash-de-teste",
      is_master_email: true,
    });
    expect(await linkCount(master.user.id)).toBe(1);
    expect((await session(master.sessionId)).revoked_at).toBeNull();
  });

  it("recusa o último administrador (LAST_ADMIN_PROTECTED) e quem não é administrador", async () => {
    const ctx = await setupOrg("c5-ultimo");
    const member = await linkedMember(ctx, "membro");
    // o administrador do contexto pede a própria eliminação: não há outro administrador que entre
    const last = await erase(ctx, ctx.adminExternal);
    expectError(last, "LAST_ADMIN_PROTECTED");
    expect(await userRow(ctx.admin.id)).toMatchObject({ status: "ativo" });
    expect(await linkCount(ctx.admin.id)).toBe(1);
    // ator que não é administrador do produto
    expectError(
      await erase(ctx, member.external, { human: member.external }),
      "ACTOR_NOT_PRODUCT_ADMIN",
    );
    expect(await userRow(member.user.id)).toMatchObject({ status: "ativo" });
    // com um segundo administrador que entra, o primeiro pode sair
    const second = await linkedMember(ctx, "segundo", "org_admin");
    const ok = await erase(ctx, ctx.adminExternal, { human: second.external });
    expect(ok.res.statusCode).toBe(200);
  });

  it("eliminação local (removeUser): recusa mestre e último administrador; apaga iam_*; repetir é unchanged", async () => {
    const ctx = await setupOrg("c5-local");
    const actor = await createSyntheticUser(
      ctx.org,
      `ator-${ctx.org.id.slice(0, 6)}@t.invalid`,
      "org_admin",
    );
    const t = await linkedMember(ctx, "alvo-local");
    const tenant = tenantOf(ctx.org, actor);
    await definirModo(ctx, "frozen");

    // mestre
    const master = await linkedMember(ctx, "mestre-local", "org_admin");
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", master.user.id)
      .execute();
    await expect(users.removeUser(tenant, master.user.id, {}, actor.email)).rejects.toMatchObject({
      response: { code: "MASTER_EMAIL_PROTECTED" },
    });
    expect((await session(master.sessionId)).revoked_at).toBeNull();

    purge.mockClear();
    const linkLocal = await migrator
      .selectFrom("iam_account_link")
      .select("account_link_id")
      .where("local_user_id", "=", t.user.id)
      .executeTakeFirstOrThrow();
    const out = await users.removeUser(tenant, t.user.id, {}, actor.email);
    expect(out).toMatchObject({ status: "removido", credencialApagada: true });
    expect(await linkCount(t.user.id)).toBe(0);
    expect((await session(t.sessionId)).revoked_at).not.toBeNull();
    expect(purge).toHaveBeenCalledWith(ctx.org.id, t.user.id, {
      accountLinkId: linkLocal.account_link_id,
      externalId: t.external,
    });
    expect(out).not.toHaveProperty("accountLinkId");
    const erased = await outbox(ctx.org.id, "local_erasure");
    expect(erased).toHaveLength(1);
    expect(erased[0]).toMatchObject({ local_user_id: t.user.id, actor_local_user_id: actor.id });
    expect(JSON.stringify(erased[0]?.payload)).not.toMatch(/@|Nome/);

    const again = await users.removeUser(tenant, t.user.id, {}, actor.email);
    expect(again).toMatchObject({ status: "removido", unchanged: true });
    expect(await outbox(ctx.org.id, "local_erasure")).toHaveLength(1);

    // último administrador: `ator` e `master` são os administradores ativos; o ator some, o mestre fica
    const solo = await setupOrg("c5-local-solo");
    const soloAdmin = await createSyntheticUser(
      solo.org,
      `solo-${solo.org.id.slice(0, 6)}@t.invalid`,
      "org_admin",
    );
    await migrator
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", solo.admin.id)
      .execute();
    const other = await createSyntheticUser(
      solo.org,
      `outro-${solo.org.id.slice(0, 6)}@t.invalid`,
      "member",
    );
    await expect(
      users.removeUser(tenantOf(solo.org, other), soloAdmin.id, {}, other.email),
    ).rejects.toThrow(/sem nenhum administrador/);
    expect(await userRow(soloAdmin.id)).toMatchObject({ status: "ativo" });
  });
});

describe("P07 — gravado na mesma transação e drenado ao CMIaM (aceite 2)", () => {
  async function guardTrigger(orgId: string) {
    await sql`create or replace function c5_boom() returns trigger language plpgsql as $$ begin raise exception 'c5 rollback'; end $$`.execute(
      migrator,
    );
    await sql
      .raw(
        `create trigger c5_boom_${orgId.replaceAll("-", "")} before insert on iam_event_outbox for each row when (new.organization_id = '${orgId}') execute function c5_boom()`,
      )
      .execute(migrator);
  }
  const dropGuard = (orgId: string) =>
    sql
      .raw(`drop trigger c5_boom_${orgId.replaceAll("-", "")} on iam_event_outbox`)
      .execute(migrator);

  it("desligamento local grava local_deactivation; sem o evento, o desligamento desfaz (rollback)", async () => {
    const ctx = await setupOrg("c5-p07-deact");
    const actor = await createSyntheticUser(
      ctx.org,
      `ator-${ctx.org.id.slice(0, 6)}@t.invalid`,
      "org_admin",
    );
    const m = await linkedMember(ctx, "desligado");
    const tenant = tenantOf(ctx.org, actor);
    await definirModo(ctx, "frozen");

    await guardTrigger(ctx.org.id);
    await expect(users.deactivateUser(tenant, m.user.id, { reason: "saiu" })).rejects.toThrow();
    await dropGuard(ctx.org.id);
    expect(await userRow(m.user.id)).toMatchObject({ status: "ativo", deactivation_reason: null });
    expect((await session(m.sessionId)).revoked_at).toBeNull();
    expect(await outbox(ctx.org.id)).toHaveLength(0);

    await users.deactivateUser(tenant, m.user.id, { reason: "texto livre com dado pessoal" });
    const rows = await outbox(ctx.org.id, "local_deactivation");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      local_user_id: m.user.id,
      actor_local_user_id: actor.id,
      sent_at: null,
    });
    expect(JSON.stringify(rows[0]?.payload)).not.toContain("texto livre");

    await definirModo(ctx, "managed");
    // CRM-L14 (20b): conta vinculada ao CMIaM não se reativa aqui (409); sem o vínculo, é local e volta
    await expect(users.reactivateUser(tenant, m.user.id)).rejects.toMatchObject({ status: 409 });
    await migrator.deleteFrom("iam_account_link").where("local_user_id", "=", m.user.id).execute();
    // reativar encerra a origem do desligamento
    await users.reactivateUser(tenant, m.user.id);
    expect((await outbox(ctx.org.id, "local_deactivation"))[0]?.cleared_at).not.toBeNull();
  });

  it("eliminação local: sem o evento local_erasure, a eliminação inteira desfaz (rollback)", async () => {
    const ctx = await setupOrg("c5-p07-erase");
    const actor = await createSyntheticUser(
      ctx.org,
      `ator-${ctx.org.id.slice(0, 6)}@t.invalid`,
      "org_admin",
    );
    const t = await linkedMember(ctx, "alvo-rb");
    const tenant = tenantOf(ctx.org, actor);
    await definirModo(ctx, "frozen");

    await guardTrigger(ctx.org.id);
    await expect(users.removeUser(tenant, t.user.id, {}, actor.email)).rejects.toThrow();
    await dropGuard(ctx.org.id);
    expect(await userRow(t.user.id)).toMatchObject({
      status: "ativo",
      password_hash: "hash-de-teste",
    });
    expect(await linkCount(t.user.id)).toBe(1);
    expect((await session(t.sessionId)).revoked_at).toBeNull();
    expect(await outbox(ctx.org.id)).toHaveLength(0);
  });

  it("o drenador entrega em lote ao CMIaM simulado, repete após falha e marca como enviado", async () => {
    const ctx = await setupOrg("c5-p07-drain");
    const actor = await createSyntheticUser(
      ctx.org,
      `ator-${ctx.org.id.slice(0, 6)}@t.invalid`,
      "org_admin",
    );
    const a = await linkedMember(ctx, "dren-a");
    const b = await linkedMember(ctx, "dren-b");
    const tenant = tenantOf(ctx.org, actor);
    await definirModo(ctx, "frozen");
    await users.deactivateUser(tenant, a.user.id, {});
    await users.removeUser(tenant, b.user.id, {}, actor.email);
    await definirModo(ctx, "managed");

    const received: { body: Record<string, unknown>; url: string }[] = [];
    let mode: "down" | "ok" | "unchanged" = "down";
    const fetchImpl = (async (url: string, init: { body: Buffer }) => {
      const body = JSON.parse(Buffer.from(init.body).toString("utf8")) as {
        events: { event_id: string }[];
      };
      received.push({ body, url });
      if (mode === "down") return new Response("x", { status: 503 });
      return new Response(
        JSON.stringify({
          contract_version: "1",
          item_result: body.events.map((e) => ({
            item_ref: e.event_id,
            outcome: mode === "ok" ? "created" : "unchanged",
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;
    const { OidcClient } = await import("@cmiam/product-sdk");
    const key = testing.generateEd25519("c5-sdk");
    oidcFake.client = () =>
      new OidcClient({
        issuer: "https://iam.teste.invalid",
        baseUrl: "https://iam.teste.invalid",
        clientId: "cmcrm",
        redirectUri: "https://crm.teste.invalid/cb",
        boundOrg: ctx.org.id,
        keys: [{ kid: key.kid, privateKey: key.privateKey }] as never,
        contractVersions: ["1"],
        fetchImpl,
      });

    const t0 = new Date();
    const down = await events.drainOrganization(ctx.org.id, t0);
    expect(down).toEqual({ sent: 0, retried: 2 });
    expect(received).toHaveLength(1);
    const first = received[0]!.body as {
      idempotency_key: string;
      events: { event_type: string; local_user_id: string; payload: unknown }[];
    };
    expect(received[0]!.url).toContain("/internal/v1/product-events");
    expect(first.events.map((e) => e.event_type).sort()).toEqual([
      "local_deactivation",
      "local_erasure",
    ]);
    expect(JSON.stringify(first)).not.toMatch(/@|Nome|11999990000/);
    const pending = await outbox(ctx.org.id);
    expect(
      pending.every((r) => r.sent_at === null && r.attempts === 1 && r.last_error === "http_503"),
    ).toBe(true);
    // antes da espera: nada é reenviado
    expect(await events.drainOrganization(ctx.org.id, new Date(t0.getTime() + 1000))).toEqual({
      sent: 0,
      retried: 0,
    });

    mode = "ok";
    const later = new Date(t0.getTime() + 3 * 60_000);
    expect(await events.drainOrganization(ctx.org.id, later)).toEqual({ sent: 2, retried: 0 });
    const second = received[1]!.body as { idempotency_key: string };
    expect(second.idempotency_key).toBe(first.idempotency_key);
    expect(
      (await outbox(ctx.org.id)).every((r) => r.sent_at !== null && r.last_error === null),
    ).toBe(true);
    expect(
      await events.drainOrganization(ctx.org.id, new Date(later.getTime() + 3 * 60_000)),
    ).toEqual({ sent: 0, retried: 0 });
    expect(received).toHaveLength(2);
  });
});

describe("importador em par (aceite 2)", () => {
  it("nenhuma tabela iam_* viaja: o importador não conhece nenhuma delas", async () => {
    const { EXPORTED_TABLES, EXCLUDED_TABLES_REASON } =
      await import("../../src/modules/privacy/tenant-export.js");
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const importer = readFileSync(
      fileURLToPath(
        new URL("../../../../packages/db/scripts/import-tenant-export.ts", import.meta.url),
      ),
      "utf8",
    );
    const iam = Object.keys(EXCLUDED_TABLES_REASON).filter((t) => t.startsWith("iam_"));
    expect(iam).toEqual(
      expect.arrayContaining(["iam_account_link", "iam_refusal_ledger", "iam_event_outbox"]),
    );
    for (const table of iam) {
      expect(EXPORTED_TABLES as readonly string[]).not.toContain(table);
      expect(importer, `${table} não pode estar em TABLE_ORDER do importador`).not.toContain(
        `"${table}"`,
      );
      expect((EXCLUDED_TABLES_REASON as Record<string, string>)[table]!.length).toBeGreaterThan(40);
    }
    // todas as tabelas iam_* do banco com organization_id estão classificadas (a guarda de completude)
    const rows = await migrator
      .selectFrom("information_schema.columns" as never)
      .select(["table_name" as never])
      .where("table_schema" as never, "=", "public")
      .where("column_name" as never, "=", "organization_id")
      .execute();
    const dbIam = [
      ...new Set((rows as unknown as { table_name: string }[]).map((r) => r.table_name)),
    ].filter((t) => t.startsWith("iam_"));
    expect(dbIam.filter((t) => !(t in EXCLUDED_TABLES_REASON))).toEqual([]);
  });
});
