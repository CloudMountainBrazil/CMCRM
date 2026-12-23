import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ERROR_CATALOG, sha256b64u, signJws, testing, type ErrorCode } from "@cmiam/product-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { SessionRevocationCache } from "../../src/modules/auth/session-revocation-cache.service.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CmiamSecurityFeedService } from "../../src/modules/cmiam-contingency/cmiam-security-feed.service.js";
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

/**
 * F4 do CMIaM, C1 — R07 (revogação de sessões), R02 (provisão em lote) e R03 (alteração) pelo HTTP
 * real da porta de máquina `/api/external/cmiam`, com tokens assinados aqui por chaves geradas em
 * execução. Vetores: CMIaM `docs/03-api-de-maquina.md` (R02, R03, R07; §5 idempotência).
 */

const migrator = getMigratorDb();
const BASE = "/api/external/cmiam";
let app: NestFastifyApplication;
let revocation: SessionRevocationCache;

afterAll(async () => {
  await closeTestDbConnections();
});

async function bootApp(): Promise<void> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      DbModule,
      AuthModule,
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
  revocation = moduleRef.get(SessionRevocationCache, { strict: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

interface Ctx {
  org: SyntheticOrg;
  write: ReturnType<typeof testing.generateEd25519>;
  admin: SyntheticUser;
  adminExternal: string;
  tag: string;
}

async function link(
  organizationId: string,
  userId: string,
  external: string,
  linkId = randomUUID(),
) {
  await migrator
    .insertInto("iam_account_link")
    .values({
      organization_id: organizationId,
      account_link_id: linkId,
      local_user_id: userId,
      external_id: external,
      status: "active",
    })
    .execute();
  return linkId;
}

async function setupOrg(label: string): Promise<Ctx> {
  const org = await createSyntheticOrg(label);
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
      key_class: "write",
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
  return { org, write, admin, adminExternal, tag };
}

interface Call {
  method: "POST" | "PATCH";
  target: string;
  scope: string;
  body?: unknown;
  trigger?: string;
  /** `null` = sem `actor_human`; ausente = o administrador do contexto. */
  human?: string | null;
}

async function send(ctx: Ctx, call: Call) {
  const body = call.body === undefined ? undefined : JSON.stringify(call.body);
  const trigger = call.trigger ?? "admin_action";
  const jti = randomUUID();
  const iat = Math.floor(Date.now() / 1000);
  const human = call.human === undefined ? ctx.adminExternal : call.human;
  const claims = {
    iss: "https://iam.teste.invalid",
    aud: "cmcrm",
    organization_id: ctx.org.id,
    iat,
    exp: iat + 60,
    jti,
    contract_version: "1",
    scope: call.scope,
    license_state: "active",
    htm: call.method,
    htp: call.target,
    body_sha256: sha256b64u(body === undefined ? new Uint8Array() : Buffer.from(body)),
    actor_machine: { system: "cmiam", component: "teste", trigger },
    actor_human: trigger === "admin_action" ? { external_id: human } : null,
  };
  const token = signJws(
    { alg: "EdDSA", typ: "cmiam-machine+jwt", kid: ctx.write.kid },
    claims,
    ctx.write.privateKey,
  );
  const res = await app.inject({
    method: call.method,
    url: call.target,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { payload: body }),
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

let keySeq = 0;
const nextKey = (p: string) => `${p}-chave-de-teste-${String(++keySeq).padStart(8, "0")}`;

async function session(ctx: Ctx, userId: string) {
  const id = randomUUID();
  await migrator
    .insertInto("user_sessions")
    .values({
      id,
      organization_id: ctx.org.id,
      user_id: userId,
      refresh_token_hash: randomUUID(),
      expires_at: "2027-01-01T00:00:00.000Z",
    })
    .execute();
  return id;
}
const sessionRow = (id: string) =>
  migrator
    .selectFrom("user_sessions")
    .select(["revoked_at", "revoked_reason"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
const userRow = (id: string) =>
  migrator.selectFrom("users").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
const audits = (orgId: string, action: string) =>
  migrator
    .selectFrom("audit_log")
    .selectAll()
    .where("organization_id", "=", orgId)
    .where("action", "=", action)
    .execute();

// ===========================================================================================
// R07
// ===========================================================================================

describe("/api/external/cmiam: R07 revogação de sessões", () => {
  let ctx: Ctx;
  let target: SyntheticUser;
  let bystander: SyntheticUser;
  const targetExternal = randomUUID();

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c1-r07");
    target = await createSyntheticUser(ctx.org, `t-${ctx.tag}@teste.invalid`);
    bystander = await createSyntheticUser(ctx.org, `b-${ctx.tag}@teste.invalid`);
    await link(ctx.org.id, target.id, targetExternal);
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  const revoke = (external: string, body: unknown, extra: Partial<Call> = {}) =>
    send(ctx, {
      method: "POST",
      target: `${BASE}/users/${external}/revoke-sessions`,
      scope: "sessions.revoke",
      body,
      ...extra,
    });

  it("revoga todas as sessões da conta (e só dela), derruba o cache do guard e audita sem dado pessoal", async () => {
    const s1 = await session(ctx, target.id);
    const s2 = await session(ctx, target.id);
    const other = await session(ctx, bystander.id);
    const key = nextKey("r07");
    const r = await revoke(targetExternal, { idempotency_key: key, reason_code: "security" });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.idempotent_replay).toBe(false);
    expect(r.json.result).toEqual({
      outcome: "updated",
      external_id: targetExternal,
      local_user_id: target.id,
      effective_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
    });
    for (const id of [s1, s2]) {
      expect(await sessionRow(id)).toMatchObject({ revoked_reason: "cmiam-security" });
      expect((await sessionRow(id)).revoked_at).not.toBeNull();
      expect(revocation.estaRevogado(id)).toBe(true);
    }
    expect((await sessionRow(other)).revoked_at).toBeNull();
    // a conta continua como estava
    expect(await userRow(target.id)).toMatchObject({ status: "ativo" });

    const rows = await audits(ctx.org.id, "cmiam.sessions.revoke");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0]!.changes)).not.toContain("@");
    expect(rows[0]!.actor_user_id).toBe(ctx.admin.id);

    // reenvio igual: mesmo resultado, nada novo
    const again = await revoke(targetExternal, { idempotency_key: key, reason_code: "security" });
    expect(again.json.idempotent_replay).toBe(true);
    expect(again.json.result).toEqual(r.json.result);
    expect(await audits(ctx.org.id, "cmiam.sessions.revoke")).toHaveLength(1);
  });

  it("system_event (sem actor_human) vale; chave reutilizada com corpo diferente é IDEMPOTENCY_KEY_REUSED", async () => {
    const s = await session(ctx, target.id);
    const key = nextKey("r07");
    const r = await revoke(
      targetExternal,
      { idempotency_key: key, reason_code: "central_logout" },
      { trigger: "system_event", human: null },
    );
    expect(r.res.statusCode).toBe(200);
    expect(await sessionRow(s)).toMatchObject({ revoked_reason: "cmiam-central_logout" });
    const reused = await revoke(targetExternal, { idempotency_key: key, reason_code: "security" });
    expectError(reused, "IDEMPOTENCY_KEY_REUSED");
  });

  it("recusas: sem vínculo, conta removida, motivo fora da lista", async () => {
    expectError(
      await revoke(randomUUID(), { idempotency_key: nextKey("r07"), reason_code: "security" }),
      "ACCOUNT_LINK_NOT_FOUND",
    );
    const gone = await createSyntheticUser(ctx.org, `g-${ctx.tag}@teste.invalid`);
    const goneExternal = randomUUID();
    await link(ctx.org.id, gone.id, goneExternal);
    await migrator
      .updateTable("users")
      .set({ status: "removido" })
      .where("id", "=", gone.id)
      .execute();
    expectError(
      await revoke(goneExternal, { idempotency_key: nextKey("r07"), reason_code: "admin_request" }),
      "USER_TERMINAL",
    );
    expectError(
      await revoke(targetExternal, { idempotency_key: nextKey("r07"), reason_code: "outro" }),
      "VALIDATION_FAILED",
    );
  });
});

// ===========================================================================================
// R02
// ===========================================================================================

describe("/api/external/cmiam: R02 provisão em lote", () => {
  let ctx: Ctx;
  let other: Ctx;
  let profileId: string;
  let adminProfileId: string;
  let foreignProfileId: string;
  let teamId: string;
  let inactiveTeamId: string;

  const provision = (items: unknown[], extra: Partial<Call> = {}, key = nextKey("r02")) =>
    send(ctx, {
      method: "POST",
      target: `${BASE}/users/provision`,
      scope: "users.provision",
      body: { idempotency_key: key, items },
      ...extra,
    });
  const item = (ref: string, email: string, over: Record<string, unknown> = {}) => ({
    item_ref: ref,
    external_id: randomUUID(),
    account_link_id: randomUUID(),
    name: `Pessoa ${ref}`,
    email,
    assignment: { permission_profile_id: null, team_id: null },
    ...over,
  });
  const results = (r: { json: { result: { item_result: Record<string, unknown>[] } } }) =>
    r.json.result.item_result;

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c1-r02");
    other = await setupOrg("c1-r02o");
    const mkProfile = async (c: Ctx, slug: string, capabilities: string[]) =>
      (
        await migrator
          .insertInto("permission_profiles")
          .values({
            organization_id: c.org.id,
            slug,
            name: slug,
            capabilities: JSON.stringify(capabilities) as never,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    profileId = await mkProfile(ctx, "vendas-c1", ["leads.read"]);
    adminProfileId = await mkProfile(ctx, "gestor-c1", ["leads.read", "ai.governance"]);
    foreignProfileId = await mkProfile(other, "vendas-c1-o", ["leads.read"]);
    const mkTeam = async (name: string, isActive: boolean) =>
      (
        await migrator
          .insertInto("teams")
          .values({ organization_id: ctx.org.id, name, is_active: isActive })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    teamId = await mkTeam("Equipe C1", true);
    inactiveTeamId = await mkTeam("Equipe C1 inativa", false);
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
    await deleteSyntheticOrg(other.org.id);
    await migrator
      .deleteFrom("platform_operators")
      .where("email", "like", "%@c1-r02.invalid")
      .execute();
  });

  it("identity (ESPEC-F1 (d)): grava na criação, o reenvio não sobrescreve e recusa fora do formato", async () => {
    const identity = { status: "invited", mfa_enrolled: false, never_signed_in_origin: "invite" };
    const a = item("1", `id-${ctx.tag}@exemplo.invalid`, { identity });
    const gravado = () =>
      migrator
        .selectFrom("iam_account_link")
        .select(["identity_status", "identity_mfa_enrolled", "identity_origin"])
        .where("account_link_id", "=", a.account_link_id)
        .executeTakeFirstOrThrow();
    expect(results(await provision([a]))[0]).toMatchObject({ outcome: "created" });
    expect(await gravado()).toEqual({
      identity_status: "invited",
      identity_mfa_enrolled: false,
      identity_origin: "invite",
    });
    const depois = { ...a, identity: { status: "active", mfa_enrolled: true } };
    expect(results(await provision([depois]))[0]).toMatchObject({ outcome: "unchanged" });
    expect(await gravado()).toMatchObject({ identity_status: "invited" });
    const r = await provision([
      {
        ...a,
        identity: { status: "active", mfa_enrolled: true, never_signed_in_origin: "invite" },
      },
    ]);
    expectError(r, "VALIDATION_FAILED");
  });

  it("cria conta ATIVA, membro, SEM senha, com vínculo ativo; auditoria sem nome nem e-mail", async () => {
    const a = item("1", `Um-${ctx.tag}@exemplo.invalid`, {
      assignment: { permission_profile_id: profileId, team_id: teamId },
    });
    const b = item("2", `dois-${ctx.tag}@exemplo.invalid`);
    const r = await provision([a, b]);
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result.summary).toEqual({ total: 2, succeeded: 2, failed: 0 });
    const [ra, rb] = results(r);
    expect(ra).toEqual({
      item_ref: "1",
      outcome: "created",
      external_id: a.external_id,
      local_user_id: expect.any(String),
      account_link_id: a.account_link_id,
    });
    expect(rb).toMatchObject({ item_ref: "2", outcome: "created" });

    const u = await userRow(ra!["local_user_id"] as string);
    expect(u).toMatchObject({
      status: "ativo",
      role: "member",
      password_hash: null,
      is_master_email: false,
      email: `um-${ctx.tag}@exemplo.invalid`,
      permission_profile_id: profileId,
      team_id: teamId,
    });
    expect(await userRow(rb!["local_user_id"] as string)).toMatchObject({
      permission_profile_id: null,
      team_id: null,
    });
    const l = await migrator
      .selectFrom("iam_account_link")
      .selectAll()
      .where("account_link_id", "=", a.account_link_id)
      .executeTakeFirstOrThrow();
    expect(l).toMatchObject({ status: "active", external_id: a.external_id, local_user_id: u.id });
    const rows = await audits(ctx.org.id, "cmiam.user.provision");
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const row of rows) expect(JSON.stringify(row.changes)).not.toMatch(/@|Pessoa/);
    // o gatilho de `users` também sai sem nome e e-mail quando quem age é o CMIaM
    const trig = await migrator
      .selectFrom("audit_log")
      .select("changes")
      .where("organization_id", "=", ctx.org.id)
      .where("entity_table", "=", "users")
      .where("entity_id", "=", u.id)
      .execute();
    expect(trig.length).toBeGreaterThan(0);
    for (const t of trig) expect(JSON.stringify(t.changes)).not.toMatch(/@|Pessoa/);
  });

  it("mesmo external_id e mesmos dados: unchanged; dados diferentes: EXTERNAL_ID_CONFLICT; reenvio idempotente", async () => {
    const a = item("1", `un-${ctx.tag}@exemplo.invalid`);
    const key = nextKey("r02");
    const first = await provision([a], {}, key);
    expect(results(first)[0]).toMatchObject({ outcome: "created" });
    const replay = await provision([a], {}, key);
    expect(replay.json.idempotent_replay).toBe(true);
    expect(replay.json.result).toEqual(first.json.result);

    const same = await provision([a]);
    expect(results(same)[0]).toMatchObject({
      outcome: "unchanged",
      local_user_id: results(first)[0]!["local_user_id"],
    });
    const diff = await provision([{ ...a, name: "Outro nome" }]);
    expect(results(diff)[0]).toMatchObject({
      outcome: "failed",
      error: { code: "EXTERNAL_ID_CONFLICT", retryable: false },
    });
    const linkConflict = await provision([
      item("1", `lc-${ctx.tag}@exemplo.invalid`, { account_link_id: a.account_link_id }),
    ]);
    expect(results(linkConflict)[0]).toMatchObject({
      outcome: "failed",
      error: { code: "ACCOUNT_LINK_CONFLICT" },
    });
  });

  it("EMAIL_CONFLICT por lower(email), contra outro tenant e contra platform_operators: mesma resposta, lote parcial", async () => {
    const mine = await createSyntheticUser(ctx.org, `Existente-${ctx.tag}@exemplo.invalid`);
    const theirs = await createSyntheticUser(other.org, `fora-${ctx.tag}@exemplo.invalid`);
    const operatorEmail = `operador-${ctx.tag}@c1-r02.invalid`;
    await migrator.insertInto("platform_operators").values({ email: operatorEmail }).execute();
    const ok = item("ok", `livre-${ctx.tag}@exemplo.invalid`);
    const before = await migrator
      .selectFrom("iam_account_link")
      .select("account_link_id")
      .where("organization_id", "=", ctx.org.id)
      .execute();
    const r = await provision([
      item("a", mine.email.toUpperCase()),
      item("b", theirs.email),
      item("c", operatorEmail),
      ok,
    ]);
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result.summary).toEqual({ total: 4, succeeded: 1, failed: 3 });
    const [a, b, c, d] = results(r);
    const errors = [a, b, c].map((x) => (x as { error: unknown }).error);
    expect(errors[0]).toEqual({
      code: "EMAIL_CONFLICT",
      message: "E-mail já usado por outra conta.",
      retryable: false,
      details: {},
    });
    expect(errors[1]).toEqual(errors[0]);
    expect(errors[2]).toEqual(errors[0]);
    expect(d).toMatchObject({ item_ref: "ok", outcome: "created" });
    // e-mail existente NUNCA vincula
    const after = await migrator
      .selectFrom("iam_account_link")
      .select("account_link_id")
      .where("organization_id", "=", ctx.org.id)
      .execute();
    expect(after).toHaveLength(before.length + 1);
    // o e-mail do operador não virou conta
    expect(
      await migrator.selectFrom("users").select("id").where("email", "=", operatorEmail).execute(),
    ).toHaveLength(0);
  });

  it("assignment: perfil sensível sem chamador administrador, perfil/equipe inválidos ou de outro tenant e equipe inativa", async () => {
    const semAdmin = await provision(
      [
        item("adm", `adm-${ctx.tag}@exemplo.invalid`, {
          assignment: { permission_profile_id: adminProfileId, team_id: null },
        }),
      ],
      { trigger: "directory_sync", human: null },
    );
    expect(results(semAdmin).map((x) => (x as { error: { code: string } }).error.code)).toEqual([
      "ADMIN_SCOPE_REQUIRED",
    ]);
    const r = await provision([
      item("nope", `nope-${ctx.tag}@exemplo.invalid`, {
        assignment: { permission_profile_id: randomUUID(), team_id: null },
      }),
      item("foreign", `forn-${ctx.tag}@exemplo.invalid`, {
        assignment: { permission_profile_id: foreignProfileId, team_id: null },
      }),
      item("inat", `inat-${ctx.tag}@exemplo.invalid`, {
        assignment: { permission_profile_id: null, team_id: inactiveTeamId },
      }),
      item("naouuid", `nuuid-${ctx.tag}@exemplo.invalid`, {
        assignment: { permission_profile_id: "perfil-exemplo-0001", team_id: null },
      }),
    ]);
    const codes = results(r).map((x) => (x as { error: { code: string } }).error.code);
    expect(codes).toEqual([
      "ASSIGNMENT_INVALID",
      "ASSIGNMENT_INVALID",
      "ASSIGNMENT_INVALID",
      "ASSIGNMENT_INVALID",
    ]);
    expect(
      await migrator
        .selectFrom("users")
        .select("id")
        .where("organization_id", "=", ctx.org.id)
        .where(
          "email",
          "in",
          ["adm", "nope", "forn", "inat", "nuuid"].map((p) => `${p}-${ctx.tag}@exemplo.invalid`),
        )
        .execute(),
    ).toHaveLength(0);
  });

  it("CRM-SCOPE: Gestor (ai.governance) e Diretor (approvals.decide.exception) por R02 com chamador administrador entram como member, nunca org_admin", async () => {
    const diretorId = (
      await migrator
        .insertInto("permission_profiles")
        .values({
          organization_id: ctx.org.id,
          slug: "diretor-c1",
          name: "diretor-c1",
          capabilities: JSON.stringify(["leads.read", "approvals.decide.exception"]) as never,
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const r = await provision([
      item("gestor", `gestor-${ctx.tag}@exemplo.invalid`, {
        assignment: { permission_profile_id: adminProfileId, team_id: null },
      }),
      item("diretor", `diretor-${ctx.tag}@exemplo.invalid`, {
        assignment: { permission_profile_id: diretorId, team_id: null },
      }),
    ]);
    expect(results(r).map((x) => (x as { outcome: string }).outcome)).toEqual([
      "created",
      "created",
    ]);
    const rows = await migrator
      .selectFrom("users")
      .select(["email", "role", "permission_profile_id"])
      .where("organization_id", "=", ctx.org.id)
      .where("email", "in", [
        `gestor-${ctx.tag}@exemplo.invalid`,
        `diretor-${ctx.tag}@exemplo.invalid`,
      ])
      .orderBy("email")
      .execute();
    expect(rows).toEqual([
      {
        email: `diretor-${ctx.tag}@exemplo.invalid`,
        role: "member",
        permission_profile_id: diretorId,
      },
      {
        email: `gestor-${ctx.tag}@exemplo.invalid`,
        role: "member",
        permission_profile_id: adminProfileId,
      },
    ]);
  });

  it("erro de esquema recusa o lote inteiro, antes de qualquer efeito; chave read não chama R02 (escopo)", async () => {
    const good = item("1", `esq-${ctx.tag}@exemplo.invalid`);
    expectError(
      await provision([
        good,
        { ...item("2", `esq2-${ctx.tag}@exemplo.invalid`), assignment: undefined },
      ]),
      "VALIDATION_FAILED",
    );
    expectError(
      await provision([good, { ...good, external_id: randomUUID() }]),
      "VALIDATION_FAILED",
    ); // item_ref repetido
    expectError(await provision([{ ...good, email: "sem-arroba" }]), "VALIDATION_FAILED");
    expectError(await provision([]), "VALIDATION_FAILED");
    expect(
      await migrator.selectFrom("users").select("id").where("email", "=", good.email).execute(),
    ).toHaveLength(0);
  });
});

// ===========================================================================================
// R03
// ===========================================================================================

describe("/api/external/cmiam: R03 alteração", () => {
  let ctx: Ctx;
  let other: Ctx;
  let u: SyntheticUser;
  let member: SyntheticUser;
  let master: SyntheticUser;
  const uExt = randomUUID();
  const memberExt = randomUUID();
  const masterExt = randomUUID();

  const patch = (external: string, changes: unknown, extra: Partial<Call> = {}) =>
    send(ctx, {
      method: "PATCH",
      target: `${BASE}/users/${external}`,
      scope: "users.update",
      body: { idempotency_key: nextKey("r03"), changes },
      ...extra,
    });

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c1-r03");
    other = await setupOrg("c1-r03o");
    u = await createSyntheticUser(ctx.org, `u-${ctx.tag}@exemplo.invalid`);
    member = await createSyntheticUser(ctx.org, `m-${ctx.tag}@exemplo.invalid`);
    master = await createSyntheticUser(ctx.org, `mestre-${ctx.tag}@exemplo.invalid`, "org_admin");
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", master.id)
      .execute();
    await link(ctx.org.id, u.id, uExt);
    await link(ctx.org.id, member.id, memberExt);
    await link(ctx.org.id, master.id, masterExt);
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
    await deleteSyntheticOrg(other.org.id);
    await migrator
      .deleteFrom("platform_operators")
      .where("email", "like", "%@c1-r03.invalid")
      .execute();
  });

  it("nome e e-mail: atualiza, grava e-mail minúsculo, REVOGA as sessões e audita sem dado pessoal", async () => {
    const s = await session(ctx, u.id);
    const r = await patch(uExt, { name: "Pessoa Nova", email: `Novo-${ctx.tag}@exemplo.invalid` });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result).toEqual({
      outcome: "updated",
      external_id: uExt,
      local_user_id: u.id,
      changed_fields: ["name", "email"],
      status: "active",
      sessions_revoked: true,
    });
    expect(await userRow(u.id)).toMatchObject({
      name: "Pessoa Nova",
      email: `novo-${ctx.tag}@exemplo.invalid`,
    });
    expect(await sessionRow(s)).toMatchObject({ revoked_reason: "cmiam-troca-de-email" });
    expect(revocation.estaRevogado(s)).toBe(true);
    const rows = await audits(ctx.org.id, "cmiam.user.update");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0]!.changes)).not.toMatch(/@|Pessoa/);
  });

  it("só o nome: não revoga sessão; sem mudança: unchanged", async () => {
    const s = await session(ctx, u.id);
    const r = await patch(uExt, { name: "Só o nome" });
    expect(r.json.result).toMatchObject({
      outcome: "updated",
      changed_fields: ["name"],
      sessions_revoked: false,
    });
    expect((await sessionRow(s)).revoked_at).toBeNull();
    const same = await patch(uExt, { name: "Só o nome", email: `NOVO-${ctx.tag}@exemplo.invalid` });
    expect(same.json.result).toMatchObject({
      outcome: "unchanged",
      changed_fields: [],
      sessions_revoked: false,
    });
    expect((await sessionRow(s)).revoked_at).toBeNull();
  });

  it("identity sozinha (changes vazio): grava, responde updated e depois unchanged", async () => {
    const enviar = () =>
      patch(
        memberExt,
        {},
        {
          body: {
            idempotency_key: nextKey("r03"),
            changes: {},
            identity: { status: "suspended", mfa_enrolled: true },
          },
        },
      );
    expect((await enviar()).json.result).toMatchObject({ outcome: "updated", changed_fields: [] });
    expect((await enviar()).json.result).toMatchObject({ outcome: "unchanged" });
    const l = await migrator
      .selectFrom("iam_account_link")
      .select(["identity_status", "identity_mfa_enrolled"])
      .where("external_id", "=", memberExt)
      .executeTakeFirstOrThrow();
    expect(l).toEqual({ identity_status: "suspended", identity_mfa_enrolled: true });
    expectError(await patch(memberExt, {}), "VALIDATION_FAILED");
  });

  it("system_event em R03 vale só com identity: com qualquer mudança é TRIGGER_NOT_ALLOWED", async () => {
    const enviar = (changes: Record<string, unknown>) =>
      patch(
        memberExt,
        {},
        {
          trigger: "system_event",
          human: null,
          body: {
            idempotency_key: nextKey("r03"),
            changes,
            identity: { status: "active", mfa_enrolled: false },
          },
        },
      );
    expect((await enviar({})).json.result).toMatchObject({
      outcome: "updated",
      changed_fields: [],
    });
    expectError(await enviar({ name: "Outro Nome" }), "TRIGGER_NOT_ALLOWED");
  });

  it("EMAIL_CONFLICT (mesmo tenant, outro tenant, operador) com a mesma resposta; conta mestre protegida", async () => {
    const foreign = await createSyntheticUser(other.org, `fx-${ctx.tag}@exemplo.invalid`);
    const op = `op-${ctx.tag}@c1-r03.invalid`;
    await migrator.insertInto("platform_operators").values({ email: op }).execute();
    const bodies = [];
    for (const email of [member.email.toUpperCase(), foreign.email, op]) {
      const r = await patch(uExt, { email });
      expectError(r, "EMAIL_CONFLICT");
      bodies.push(r.json.error);
    }
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    expectError(
      await patch(masterExt, { email: `outro-${ctx.tag}@exemplo.invalid` }),
      "MASTER_EMAIL_PROTECTED",
    );
    // nome da conta mestre pode mudar
    expect((await patch(masterExt, { name: "Titular" })).res.statusCode).toBe(200);
  });

  it("recusas: sem vínculo, removida, esquema", async () => {
    expectError(await patch(randomUUID(), { name: "X" }), "ACCOUNT_LINK_NOT_FOUND");
    const gone = await createSyntheticUser(ctx.org, `gone-${ctx.tag}@exemplo.invalid`);
    const goneExt = randomUUID();
    await link(ctx.org.id, gone.id, goneExt);
    await migrator
      .updateTable("users")
      .set({ status: "removido" })
      .where("id", "=", gone.id)
      .execute();
    expectError(await patch(goneExt, { name: "X" }), "USER_TERMINAL");
    expectError(await patch(uExt, {}), "VALIDATION_FAILED");
    expectError(await patch(uExt, { role: "org_admin" }), "VALIDATION_FAILED");
    expectError(await patch(uExt, { status: "inactive" }), "VALIDATION_FAILED");
    expectError(await patch(uExt, { email: "sem-arroba" }), "VALIDATION_FAILED");
  });

  it("reativação com reactivation_origin=installation_admin: aceita sem ator administrador e grava origem; inválidos recusam", async () => {
    const off = async () => {
      await migrator
        .updateTable("users")
        .set({ status: "inativo", deactivated_at: new Date().toISOString() })
        .where("id", "=", member.id)
        .execute();
    };
    const withOrigin = (origin: unknown, changes: unknown, extra: Partial<Call> = {}) =>
      send(ctx, {
        method: "PATCH",
        target: `${BASE}/users/${memberExt}`,
        scope: "users.update",
        body: { idempotency_key: nextKey("r03o"), changes, reactivation_origin: origin },
        ...extra,
      });
    await off();
    // sem a origem, ator não administrador: regra antiga
    expectError(
      await patch(memberExt, { status: "active" }, { human: memberExt }),
      "REACTIVATION_NOT_ALLOWED",
    );
    // valores e combinações inválidos: VALIDATION_FAILED
    expectError(await withOrigin("outra", { status: "active" }), "VALIDATION_FAILED");
    expectError(await withOrigin("INSTALLATION_ADMIN", { status: "active" }), "VALIDATION_FAILED");
    expectError(await withOrigin(1, { status: "active" }), "VALIDATION_FAILED");
    expectError(await withOrigin("installation_admin", { name: "X" }), "VALIDATION_FAILED");
    // directory_sync nunca reativa, nem com a origem
    expectError(
      await withOrigin(
        "installation_admin",
        { status: "active" },
        { trigger: "directory_sync", human: null },
      ),
      "TRIGGER_NOT_ALLOWED",
    );
    expect(await userRow(member.id)).toMatchObject({ status: "inativo" });
    // com a origem: aceita, mesmo com ator que não é administrador do produto
    const r = await withOrigin("installation_admin", { status: "active" }, { human: randomUUID() });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result).toMatchObject({ outcome: "updated", changed_fields: ["status"] });
    expect(await userRow(member.id)).toMatchObject({ status: "ativo" });
    const trail = (await audits(ctx.org.id, "cmiam.user.update")).map((a) =>
      JSON.stringify(a.changes),
    );
    const mine = trail.filter((t) => t.includes("installation_admin"));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toContain("actor_human");
  });

  it("reativação: só admin_action com administrador; directory_sync é TRIGGER_NOT_ALLOWED; desligada localmente alerta", async () => {
    await migrator
      .updateTable("users")
      .set({
        status: "inativo",
        deactivated_at: new Date().toISOString(),
        deactivated_by_user_id: ctx.admin.id,
        deactivation_reason: "saiu",
      })
      .where("id", "=", member.id)
      .execute();
    // F4 (C5): a origem do desligamento local é o `local_deactivation` do outbox, gravado junto com ele.
    await migrator
      .insertInto("iam_event_outbox")
      .values({
        organization_id: ctx.org.id,
        event_type: "local_deactivation",
        local_user_id: member.id,
      })
      .execute();
    expectError(
      await patch(memberExt, { status: "active" }, { trigger: "directory_sync", human: null }),
      "TRIGGER_NOT_ALLOWED",
    );
    // ator que não é administrador do produto (o próprio membro, com vínculo ativo)
    expectError(
      await patch(memberExt, { status: "active" }, { human: memberExt }),
      "REACTIVATION_NOT_ALLOWED",
    );
    expectError(
      await patch(memberExt, { status: "active" }, { human: randomUUID() }),
      "REACTIVATION_NOT_ALLOWED",
    );
    expect(await userRow(member.id)).toMatchObject({ status: "inativo" });

    const r = await patch(memberExt, { status: "active" });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result).toMatchObject({
      outcome: "updated",
      changed_fields: ["status"],
      status: "active",
      sessions_revoked: false,
    });
    expect(await userRow(member.id)).toMatchObject({
      status: "ativo",
      deactivated_at: null,
      deactivated_by_user_id: null,
      deactivation_reason: null,
    });
    const alerts = await migrator
      .selectFrom("notifications")
      .selectAll()
      .where("organization_id", "=", ctx.org.id)
      .where("kind", "=", "cmiam_acesso_administrativo")
      .where("title", "like", "Conta desligada localmente%")
      .execute();
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.some((n) => `${n.title} ${n.body}`.includes("@"))).toBe(false);
    // já ativa: reativar de novo não muda nada
    expect((await patch(memberExt, { status: "active" })).json.result).toMatchObject({
      outcome: "unchanged",
    });
  });
});

// ===========================================================================================
// Reativação de pessoa pelo CMIaM (R06 desliga, R03 reativa, refusal_cleared limpa a recusa)
// ===========================================================================================

describe("/api/external/cmiam: caminho de volta (desligar, reativar pelo R03, limpar a recusa)", () => {
  let ctx: Ctx;
  let feed: CmiamSecurityFeedService;
  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c1-volta");
    feed = new CmiamSecurityFeedService(
      migrator as never,
      {} as never,
      { revogarSessoesDoUsuario: async () => undefined } as never,
    );
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("R06 desliga e derruba a sessão; R03 status=active reativa e audita; refusal_cleared limpa a recusa", async () => {
    const u = await createSyntheticUser(ctx.org, `v-${ctx.tag}@teste.invalid`);
    const ext = randomUUID();
    await link(ctx.org.id, u.id, ext);
    const s = await session(ctx, u.id);
    const off = await send(ctx, {
      method: "POST",
      target: `${BASE}/users/${ext}/offboard`,
      scope: "users.offboard",
      body: {
        idempotency_key: nextKey("off"),
        reason_code: "termination",
        handover: { target_local_user_id: null },
      },
    });
    expect(off.res.statusCode).toBe(200);
    expect(await userRow(u.id)).toMatchObject({ status: "inativo" });
    expect((await sessionRow(s)).revoked_at).not.toBeNull();

    // O CMIaM grava a recusa (suspensão) e depois a limpa ao reativar.
    const ev = (type: string, epoch: number) =>
      ({
        event_id: randomUUID(),
        seq: String(epoch),
        type,
        product: "cmcrm",
        local_user_id: u.id,
        external_id: ext,
        identity_epoch: String(epoch),
        refusal_code: type === "refusal_set" ? "person_suspended" : null,
        revoke_sessions: false,
      }) as never;
    expect((await feed.aplicarEvento(ctx.org.id, ev("refusal_set", 5))).resultado).toBe("aplicado");
    const abertas = () =>
      migrator
        .selectFrom("iam_refusal_ledger")
        .select(["cleared_at"])
        .where("organization_id", "=", ctx.org.id)
        .where("local_user_id", "=", u.id)
        .execute();
    expect((await abertas()).filter((r) => r.cleared_at === null)).toHaveLength(1);

    // A rota local de reativação segue fechada para conta vinculada (409): coberta em crm-l14.spec.ts.
    expect(await userRow(u.id)).toMatchObject({ status: "inativo" });

    const r = await send(ctx, {
      method: "PATCH",
      target: `${BASE}/users/${ext}`,
      scope: "users.update",
      body: { idempotency_key: nextKey("rea"), changes: { status: "active" } },
    });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result).toMatchObject({
      outcome: "updated",
      changed_fields: ["status"],
      status: "active",
    });
    expect(await userRow(u.id)).toMatchObject({ status: "ativo", deactivated_at: null });
    // A sessão antiga continua revogada: a pessoa entra de novo, não ressuscita sessão.
    expect((await sessionRow(s)).revoked_at).not.toBeNull();
    const trilha = await audits(ctx.org.id, "cmiam.user.update");
    expect(trilha.length).toBeGreaterThan(0);
    // R03 não limpa a recusa: quem limpa é o evento do feed.
    expect((await abertas()).filter((x) => x.cleared_at === null)).toHaveLength(1);

    expect((await feed.aplicarEvento(ctx.org.id, ev("refusal_cleared", 6))).resultado).toBe(
      "aplicado",
    );
    expect((await abertas()).filter((x) => x.cleared_at === null)).toHaveLength(0);
    // Evento repetido não muda nada e a trilha da recusa fica (carimbo, não apagamento).
    expect(await abertas()).toHaveLength(1);
    expect(await audits(ctx.org.id, "contingency.refusal_cleared")).toHaveLength(1);
  });
});
