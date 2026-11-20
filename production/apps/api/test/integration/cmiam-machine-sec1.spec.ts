import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ERROR_CATALOG, sha256b64u, signJws, testing, type ErrorCode } from "@cmiam/product-sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F4 do CMIaM, C-SEC1 — correções da revisão de segurança do C1+C2 (achados 1-7) e verificações A-C.
 * Pela porta de máquina real `/api/external/cmiam`, no pool real da API (10 conexões).
 */

const migrator = getMigratorDb();
const BASE = "/api/external/cmiam";
const here = path.dirname(fileURLToPath(import.meta.url));
let app: NestFastifyApplication;
let auth: AuthService;
let users: UsersTeamsService;

afterAll(async () => {
  await app.close();
  await closeTestDbConnections();
});

interface Ctx {
  org: SyntheticOrg;
  write: ReturnType<typeof testing.generateEd25519>;
  read: ReturnType<typeof testing.generateEd25519>;
  admin: SyntheticUser;
  adminExternal: string;
  tag: string;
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

async function setupOrg(label: string, mode = "managed"): Promise<Ctx> {
  const org = await createSyntheticOrg(label);
  await migrator
    .insertInto("iam_integration")
    .values({
      organization_id: org.id,
      integration_mode: mode,
      issuer: "https://iam.teste.invalid",
    })
    .execute();
  const keys = {} as Record<"write" | "read", ReturnType<typeof testing.generateEd25519>>;
  for (const keyClass of ["write", "read"] as const) {
    keys[keyClass] = testing.generateEd25519(`sec1-${keyClass}-${org.id.slice(0, 8)}`);
    await migrator
      .insertInto("iam_machine_key")
      .values({
        organization_id: org.id,
        kid: keys[keyClass].kid,
        key_class: keyClass,
        public_key: keys[keyClass].publicJwk.x,
        not_before: new Date(Date.now() - 3_600_000).toISOString(),
        not_after: new Date(Date.now() + 3_600_000).toISOString(),
        added_by: "teste",
      })
      .execute();
  }
  const tag = org.id.slice(0, 6);
  const admin = await createSyntheticUser(org, `admin-${tag}@sec1.invalid`, "org_admin");
  const adminExternal = randomUUID();
  await link(org.id, admin.id, adminExternal);
  return { org, write: keys.write, read: keys.read, admin, adminExternal, tag };
}

interface Call {
  method: "POST" | "PATCH" | "GET";
  target: string;
  scope: string;
  body?: unknown;
  trigger?: string;
  /** Organização AFIRMADA no token (padrão: a da chave). */
  claimOrg?: string;
}

async function send(ctx: Ctx, call: Call) {
  const body = call.body === undefined ? undefined : JSON.stringify(call.body);
  const trigger = call.trigger ?? "admin_action";
  const iat = Math.floor(Date.now() / 1000);
  const key = call.method === "GET" ? ctx.read : ctx.write;
  const claims = {
    iss: "https://iam.teste.invalid",
    aud: "cmcrm",
    organization_id: call.claimOrg ?? ctx.org.id,
    iat,
    exp: iat + 60,
    jti: randomUUID(),
    contract_version: "1",
    scope: call.scope,
    license_state: "active",
    htm: call.method,
    htp: call.target,
    body_sha256: sha256b64u(body === undefined ? new Uint8Array() : Buffer.from(body)),
    actor_machine: { system: "cmiam", component: "teste", trigger },
    actor_human: trigger === "admin_action" ? { external_id: ctx.adminExternal } : null,
  };
  const token = signJws(
    { alg: "EdDSA", typ: "cmiam-machine+jwt", kid: key.kid },
    claims,
    key.privateKey,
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
const nextKey = (p: string) => `${p}-sec1-chave-de-teste-${String(++keySeq).padStart(8, "0")}`;

const provision = (ctx: Ctx, items: unknown[]) =>
  send(ctx, {
    method: "POST",
    target: `${BASE}/users/provision`,
    scope: "users.provision",
    body: { idempotency_key: nextKey("r02"), items },
  });
const r02Item = (email: string) => ({
  item_ref: email,
  external_id: randomUUID(),
  account_link_id: randomUUID(),
  name: "Pessoa",
  email,
  assignment: { permission_profile_id: null, team_id: null },
});
const patchUser = (
  ctx: Ctx,
  external: string,
  changes: unknown,
  key = nextKey("r03"),
  claimOrg?: string,
) =>
  send(ctx, {
    method: "PATCH",
    target: `${BASE}/users/${external}`,
    scope: "users.update",
    body: { idempotency_key: key, changes },
    ...(claimOrg ? { claimOrg } : {}),
  });
const offboard = (
  ctx: Ctx,
  external: string,
  target: string | null,
  key = nextKey("off"),
  claimOrg?: string,
) =>
  send(ctx, {
    method: "POST",
    target: `${BASE}/users/${external}/offboard`,
    scope: "users.offboard",
    body: {
      idempotency_key: key,
      reason_code: "termination",
      handover: { target_local_user_id: target },
    },
    ...(claimOrg ? { claimOrg } : {}),
  });
const revoke = (ctx: Ctx, external: string) =>
  send(ctx, {
    method: "POST",
    target: `${BASE}/users/${external}/revoke-sessions`,
    scope: "sessions.revoke",
    body: { idempotency_key: nextKey("r07"), reason_code: "admin_request" },
  });
const handover = (ctx: Ctx, userId: string, claimOrg?: string) =>
  send(ctx, {
    method: "GET",
    target: `${BASE}/state/users/${userId}/handover`,
    scope: "state.read",
    ...(claimOrg ? { claimOrg } : {}),
  });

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
    .select(["revoked_at"])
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

async function linkedUser(ctx: Ctx, label: string) {
  const user = await createSyntheticUser(ctx.org, `${label}-${ctx.tag}@sec1.invalid`);
  const external = randomUUID();
  await link(ctx.org.id, user.id, external);
  return { user, external };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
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
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
    rawBody: true,
  });
  app.setGlobalPrefix("api");
  const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
  app.useGlobalFilters(new AllExceptionsFilter(logger as never));
  auth = moduleRef.get(AuthService, { strict: false });
  users = moduleRef.get(UsersTeamsService, { strict: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env["CMIAM_R06_MAX_PER_HOUR"];
});

// ===========================================================================================
// Achado 1 — conexão extra dentro da transação
// ===========================================================================================

describe("SEC-1 achado 1: R02/R03/R07 não pedem 2ª conexão dentro da transação", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await setupOrg("sec1-pool");
  });
  afterAll(async () => {
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("30 pedidos simultâneos (pool de 10) terminam todos, sem esgotar o pool", async () => {
    const pool = 10;
    const n = 3 * pool;
    const members: Awaited<ReturnType<typeof linkedUser>>[] = [];
    for (let i = 0; i < pool; i++) members.push(await linkedUser(ctx, `pool${i}`));
    const calls: Array<Promise<{ res: { statusCode: number }; json: unknown }>> = [];
    for (let i = 0; i < pool; i++) {
      calls.push(provision(ctx, [r02Item(`novo${i}-${ctx.tag}@sec1.invalid`)]));
      calls.push(
        patchUser(ctx, members[i]!.external, { email: `troca${i}-${ctx.tag}@sec1.invalid` }),
      );
      calls.push(revoke(ctx, members[i]!.external));
    }
    expect(calls).toHaveLength(n);
    const done = await Promise.race([
      Promise.all(calls),
      sleep(20_000).then(() => "TRAVOU" as const),
    ]);
    expect(done).not.toBe("TRAVOU");
    for (const r of done as Awaited<(typeof calls)[number]>[]) {
      expect(r.res.statusCode).toBe(200);
    }
    const created = await migrator
      .selectFrom("users")
      .select("id")
      .where("organization_id", "=", ctx.org.id)
      .where("email", "like", `novo%-${ctx.tag}@sec1.invalid`)
      .execute();
    expect(created).toHaveLength(pool);
  }, 40_000);
});

// ===========================================================================================
// Achado 2 — R03 revoga só depois do commit; a repetição refaz a revogação
// ===========================================================================================

describe("SEC-1 achado 2: R03 troca de e-mail revoga depois do commit", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await setupOrg("sec1-r03");
  });
  afterAll(async () => {
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("no instante da revogação o e-mail novo já está commitado", async () => {
    const m = await linkedUser(ctx, "commit");
    const s = await session(ctx, m.user.id);
    const novo = `commit-novo-${ctx.tag}@sec1.invalid`;
    let visto: string | undefined;
    const real = auth.revogarSessoesDoUsuario.bind(auth);
    vi.spyOn(auth, "revogarSessoesDoUsuario").mockImplementation(async (...args) => {
      visto = (await userRow(m.user.id)).email;
      return real(...args);
    });
    const r = await patchUser(ctx, m.external, { email: novo });
    expect(r.res.statusCode).toBe(200);
    expect(visto).toBe(novo);
    expect((await sessionRow(s)).revoked_at).not.toBeNull();
  });

  it("revogação falha depois do commit: a repetição devolve o resultado e REVOGA", async () => {
    const m = await linkedUser(ctx, "retry");
    const s = await session(ctx, m.user.id);
    const novo = `retry-novo-${ctx.tag}@sec1.invalid`;
    const key = nextKey("r03-retry");
    const real = auth.revogarSessoesDoUsuario.bind(auth);
    const spy = vi.spyOn(auth, "revogarSessoesDoUsuario").mockRejectedValueOnce(new Error("falha"));
    const first = await patchUser(ctx, m.external, { email: novo }, key);
    expect(first.res.statusCode).toBe(500);
    expect((await userRow(m.user.id)).email).toBe(novo);
    expect((await sessionRow(s)).revoked_at).toBeNull();

    spy.mockImplementation(real);
    const again = await patchUser(ctx, m.external, { email: novo }, key);
    expect(again.res.statusCode).toBe(200);
    expect(again.json.result).toMatchObject({ outcome: "updated", sessions_revoked: true });
    expect((await sessionRow(s)).revoked_at).not.toBeNull();
    const mine = (await audits(ctx.org.id, "cmiam.user.update")).filter(
      (a) => (a.changes as { idempotency_key?: string }).idempotency_key === key,
    );
    expect(mine).toHaveLength(1);
  });
});

// ===========================================================================================
// Achados 3, 4, 5 — R06
// ===========================================================================================

describe("SEC-1 achados 3, 4 e 5: R06", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await setupOrg("sec1-r06");
  });
  afterAll(async () => {
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("achado 3: R06 espera a linha do alvo (FOR UPDATE) e enxerga o estado já commitado", async () => {
    const m = await linkedUser(ctx, "forupd");
    let settled = false;
    let pending:
      | Promise<{ res: { statusCode: number }; json: { result: { account_status: string } } }>
      | undefined;
    await migrator.transaction().execute(async (trx) => {
      await trx.selectFrom("users").select("id").where("id", "=", m.user.id).forUpdate().execute();
      pending = offboard(ctx, m.external, null).then((r) => {
        settled = true;
        return r;
      });
      await sleep(900);
      expect(settled).toBe(false);
      await trx
        .updateTable("users")
        .set({ status: "inativo", deactivated_at: new Date().toISOString() })
        .where("id", "=", m.user.id)
        .execute();
    });
    const r = await pending!;
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result.account_status).toBe("unchanged");
  });

  it("achado 4: retry após falha na revogação devolve o original, 1 auditoria e não gasta o teto", async () => {
    process.env["CMIAM_R06_MAX_PER_HOUR"] = "1";
    const m = await linkedUser(ctx, "retry06");
    const company = await createSyntheticCompany(ctx.org, `Conta ${randomUUID().slice(0, 6)}`);
    await migrator
      .updateTable("companies")
      .set({ owner_user_id: m.user.id })
      .where("id", "=", company)
      .execute();
    const dest = await createSyntheticUser(ctx.org, `dest-${ctx.tag}@sec1.invalid`);
    const key = nextKey("off-retry");
    const real = auth.revogarSessoesDoUsuario.bind(auth);
    const spy = vi.spyOn(auth, "revogarSessoesDoUsuario").mockRejectedValueOnce(new Error("falha"));
    const first = await offboard(ctx, m.external, dest.id, key);
    expect(first.res.statusCode).toBe(500);
    spy.mockImplementation(real);
    const again = await offboard(ctx, m.external, dest.id, key);
    expect(again.res.statusCode).toBe(200);
    expect(again.json.result.account_status).toBe("inactive");
    expect(again.json.result.summary.moved).toBeGreaterThan(0);
    const mine = (await audits(ctx.org.id, "cmiam.user.offboard")).filter(
      (a) => (a.changes as { idempotency_key?: string }).idempotency_key === key,
    );
    expect(mine).toHaveLength(1);
    // o teto (1/h) foi gasto UMA vez: o próximo desligamento já é recusado
    const other = await linkedUser(ctx, "teto06");
    expectError(await offboard(ctx, other.external, null), "RATE_LIMITED");
  });

  it("achado 5: reativar conta desligada por R06 NÃO alerta 'desligada localmente'; a local alerta", async () => {
    const countAlerts = async () =>
      (
        await migrator
          .selectFrom("notifications")
          .select("id")
          .where("organization_id", "=", ctx.org.id)
          .where("title", "like", "Conta desligada localmente%")
          .execute()
      ).length;
    const viaR06 = await linkedUser(ctx, "viar06");
    expect((await offboard(ctx, viaR06.external, null)).res.statusCode).toBe(200);
    const before = await countAlerts();
    const r = await patchUser(ctx, viaR06.external, { status: "active" });
    expect(r.res.statusCode).toBe(200);
    expect(await countAlerts()).toBe(before);

    const local = await linkedUser(ctx, "local");
    await migrator
      .updateTable("users")
      .set({
        status: "inativo",
        deactivated_by_user_id: ctx.admin.id,
        deactivation_reason: "saiu da empresa",
      })
      .where("id", "=", local.user.id)
      .execute();
    // F4 (C5): quem prova a origem local é o `local_deactivation` do outbox, gravado com o desligamento.
    await migrator
      .insertInto("iam_event_outbox")
      .values({
        organization_id: ctx.org.id,
        event_type: "local_deactivation",
        local_user_id: local.user.id,
      })
      .execute();
    expect((await patchUser(ctx, local.external, { status: "active" })).res.statusCode).toBe(200);
    expect(await countAlerts()).toBeGreaterThan(before);
  });
});

// ===========================================================================================
// Achado 6 — e-mail único entre tenants
// ===========================================================================================

describe("SEC-1 achado 6: e-mail único em toda a instalação", () => {
  let a: Ctx;
  let b: Ctx;
  beforeAll(async () => {
    a = await setupOrg("sec1-em-a", "local");
    b = await setupOrg("sec1-em-b", "local");
  });
  afterAll(async () => {
    await deleteSyntheticOrg(a.org.id);
    await deleteSyntheticOrg(b.org.id);
  });

  it("o banco recusa o mesmo lower(email) em outra organização", async () => {
    await createSyntheticUser(a.org, `Dup-${a.tag}@sec1.invalid`);
    await expect(createSyntheticUser(b.org, `dup-${a.tag}@sec1.invalid`)).rejects.toMatchObject({
      constraint: "users_email_lower_key",
    });
  });

  it("dois convites simultâneos do mesmo e-mail em organizações diferentes: um passa, o outro é recusado", async () => {
    const email = `inv-${a.tag}@sec1.invalid`;
    const ctxOf = (c: Ctx) =>
      ({ organizationId: c.org.id, actorUserId: c.admin.id, userId: c.admin.id }) as never;
    const slugOf = async (c: Ctx) => {
      await createSyntheticUser(c.org, `semente-${c.tag}@sec1.invalid`); // semeia o perfil `business.write`
      const p = await migrator
        .selectFrom("permission_profiles")
        .select("slug")
        .where("organization_id", "=", c.org.id)
        .executeTakeFirstOrThrow();
      return p.slug;
    };
    const results = await Promise.allSettled([
      users.inviteUser(ctxOf(a), {
        email,
        name: "Um",
        permissionProfileSlug: await slugOf(a),
      } as never),
      users.inviteUser(ctxOf(b), {
        email,
        name: "Dois",
        permissionProfileSlug: await slugOf(b),
      } as never),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const recusa = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(recusa.reason).toMatchObject({ status: 409 });
    const rows = await migrator
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .execute();
    expect(rows).toHaveLength(1);
  });
});

// ===========================================================================================
// Achado 7 — R08 e R09 contam parked pela mesma regra
// ===========================================================================================

describe("SEC-1 achado 7: parked_item_count de R08 inclui conta removida, como R09", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await setupOrg("sec1-r08");
  });
  afterAll(async () => {
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("conta removida com item: R08 e R09 concordam", async () => {
    const m = await linkedUser(ctx, "rem");
    const company = await createSyntheticCompany(ctx.org, `Conta ${randomUUID().slice(0, 6)}`);
    await migrator
      .updateTable("companies")
      .set({ owner_user_id: m.user.id })
      .where("id", "=", company)
      .execute();
    await migrator
      .updateTable("users")
      .set({ status: "removido" })
      .where("id", "=", m.user.id)
      .execute();
    const listed = await handover(ctx, m.user.id);
    expect(listed.json.result.items.length).toBeGreaterThan(0);
    const state = await send(ctx, {
      method: "GET",
      target: `${BASE}/state/users?limit=500`,
      scope: "state.read",
    });
    const row = state.json.result.users.find(
      (u: { local_user_id: string }) => u.local_user_id === m.user.id,
    );
    expect(row.parked_item_count).toBe(listed.json.result.items.length);
  });
});

// ===========================================================================================
// Verificação A — conta de R02 não ganha senha local
// ===========================================================================================

describe("SEC-1 verificação A: conta criada por R02 (ativa, sem senha) não ganha senha local", () => {
  it.each(["managed", "preparing"])(
    "modo %s: login recusado e nenhuma senha é gravada",
    async (mode) => {
      const ctx = await setupOrg(`sec1-a-${mode}`);
      try {
        const email = `r02-${ctx.tag}@sec1.invalid`;
        const created = await provision(ctx, [r02Item(email)]);
        expect(created.res.statusCode).toBe(200);
        const row = await migrator
          .selectFrom("users")
          .selectAll()
          .where("email", "=", email)
          .executeTakeFirstOrThrow();
        expect(row).toMatchObject({ status: "ativo", password_hash: null });
        // R02 só roda em `managed`; `preparing` é o estado em que o guard HTTP não age.
        await migrator
          .updateTable("iam_integration")
          .set({ integration_mode: mode })
          .where("organization_id", "=", ctx.org.id)
          .execute();

        // login local: o mesmo 401 de senha errada
        await expect(auth.login(email, "Qualquer-Senha-1234!")).rejects.toMatchObject({
          status: 401,
        });
        // único gravador de senha (convite, redefinição pelo administrador, troca): recusa
        const definir = () =>
          auth.definirSenha(
            { organizationId: ctx.org.id, actorUserId: ctx.admin.id },
            { id: row.id, organization_id: ctx.org.id },
            "Senha-Forte-Do-Admin-9!",
            { exigirTrocaDepois: true },
          );
        await expect(definir()).rejects.toMatchObject({ status: 409 });
        expect((await userRow(row.id)).password_hash).toBeNull();
        await expect(auth.login(email, "Senha-Forte-Do-Admin-9!")).rejects.toMatchObject({
          status: 401,
        });

        // controle: de volta a `local` a conta é local e o administrador pode dar a senha que falta
        await migrator
          .updateTable("iam_integration")
          .set({ integration_mode: "local" })
          .where("organization_id", "=", ctx.org.id)
          .execute();
        await definir();
        expect((await userRow(row.id)).password_hash).not.toBeNull();
      } finally {
        await deleteSyntheticOrg(ctx.org.id);
      }
    },
  );

  it("não há 'esqueci a senha' nem reenvio de convite: só `definirSenha` grava senha", () => {
    const root = path.resolve(here, "../../src");
    const writers = [
      "modules/auth/auth.service.ts",
      "modules/users-teams/users-teams.service.ts",
      "modules/cmiam-integration/cmiam-machine-routes.service.ts",
    ].map((f) => readFileSync(path.join(root, f), "utf-8"));
    // R02 nunca grava `password_hash`; a rota de redefinição só chama `definirSenha`.
    expect(writers[2]).not.toMatch(/password_hash:\s*(?!null)/);
    expect(writers[1]).not.toMatch(/\.set\(\{[^}]*password_hash/);
  });
});

// ===========================================================================================
// Verificação B — business.write é a capacidade de criar agendamento de IA
// ===========================================================================================

describe("SEC-1 verificação B: business.write é a capacidade de criar agendamento de IA", () => {
  it("POST /ai-analysis/schedules está atrás de BusinessWriteGuard, que exige `business.write`", () => {
    const controller = readFileSync(
      path.resolve(here, "../../src/modules/ai-analysis/ai-analysis.controller.ts"),
      "utf-8",
    );
    expect(controller).toMatch(
      /@Post\("schedules"\)\s*@UseGuards\(JwtAuthGuard, BusinessWriteGuard\)/,
    );
    const guard = readFileSync(
      path.resolve(here, "../../src/modules/permissions/business-write.guard.ts"),
      "utf-8",
    );
    expect(guard).toContain('"business.write"');
  });
});

// ===========================================================================================
// Verificação C — tenant trocado = 403 em R03, R06 e R09
// ===========================================================================================

describe("SEC-1 verificação C: token que afirma outra organização = 403 TENANT_MISMATCH", () => {
  let a: Ctx;
  let b: Ctx;
  beforeAll(async () => {
    a = await setupOrg("sec1-t-a");
    b = await setupOrg("sec1-t-b");
  });
  afterAll(async () => {
    await deleteSyntheticOrg(a.org.id);
    await deleteSyntheticOrg(b.org.id);
  });

  it("R03, R06 e R09 com chave de A e org de B: 403 e nada muda em B", async () => {
    const victim = await linkedUser(b, "vitima");
    const s = await session(b, victim.user.id);
    const before = await userRow(victim.user.id);

    expectError(
      await patchUser(a, victim.external, { name: "Invadido" }, nextKey("r03"), b.org.id),
      "TENANT_MISMATCH",
    );
    expectError(
      await offboard(a, victim.external, null, nextKey("off"), b.org.id),
      "TENANT_MISMATCH",
    );
    expectError(await handover(a, victim.user.id, b.org.id), "TENANT_MISMATCH");

    const after = await userRow(victim.user.id);
    expect(after.name).toBe(before.name);
    expect(after.status).toBe("ativo");
    expect((await sessionRow(s)).revoked_at).toBeNull();
    expect(await audits(b.org.id, "cmiam.user.offboard")).toHaveLength(0);
  });
});
