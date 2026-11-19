import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  ERROR_CATALOG,
  requestFingerprint,
  sha256b64u,
  signJws,
  testing,
  type ErrorCode,
} from "@cmiam/product-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule, KYSELY_DB } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import { IMPLEMENTED_ROUTES } from "../../src/modules/cmiam-integration/cmiam-machine-routes.service.js";
import { PgIdempotencyStore } from "../../src/modules/cmiam-integration/cmiam-machine-store.js";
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
 * F3 do CMIaM, M2-2 — a porta de máquina `/api/external/cmiam` com o verificador do
 * `@cmiam/product-sdk` e as rotas R01, R08, R14, R15, R16 e R18.
 *
 * Duas frentes:
 *  1. OS VETORES DO SDK (`machine-request-vectors.json`), pedidos já assinados, rodados pelo HTTP real
 *     contra `iam_machine_key`/`iam_machine_jti`/`iam_integration` de um banco de teste: o primeiro
 *     passo do doc 03 §3 que falha tem de ser o que o vetor manda (assinatura inválida, jti repetido,
 *     classe errada, janela da chave, modo, licença...). Os vetores de limite (IP, `kid`, tamanho) não
 *     entram: o limite por IP é o `GlobalRateLimitGuard` (spec do esqueleto), o limite por `kid` é de
 *     R06/R07 (F4) e o tamanho é o `bodyLimit` do Fastify.
 *  2. As rotas, com tokens assinados aqui por chaves geradas em execução (nunca gravadas).
 */

const migrator = getMigratorDb();
const requireJson = createRequire(import.meta.url);
const sdkVectors = requireJson("@cmiam/product-sdk/vectors/machine-request-vectors.json") as {
  now: number;
  default_mode: string;
  keys: {
    kid: string;
    keyClass: string;
    tenantId: string;
    iss: string;
    notBefore: number;
    notAfter: number;
    jwk: { x: string };
  }[];
  cases: {
    id: string;
    step: number | "ok";
    request: { method: string; target: string; authorization: string; body_b64u: string };
    state: { mode?: string; jti_seen?: boolean; license_blocked?: boolean };
    expect: { ok: boolean; code?: ErrorCode; route?: string };
  }[];
};

const jwksSpy = { invalidate: vi.fn() };

afterAll(async () => {
  await closeTestDbConnections();
});
let app: NestFastifyApplication;
let db: unknown;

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
    .useValue(jwksSpy)
    .compile();
  db = moduleRef.get(KYSELY_DB);
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
    rawBody: true,
  });
  app.setGlobalPrefix("api");
  const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
  app.useGlobalFilters(new AllExceptionsFilter(logger as never));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

async function insertOrg(id: string, label: string): Promise<void> {
  await migrator
    .insertInto("organizations")
    .values({ id, name: `${label} (teste CMIaM M2-2)`, slug: `${label}-${id.slice(-6)}` })
    .execute();
}

async function setMode(organizationId: string, mode: string, issuer = "https://iam.teste.invalid") {
  await migrator
    .insertInto("iam_integration")
    .values({ organization_id: organizationId, integration_mode: mode, issuer })
    .onConflict((oc) =>
      oc.column("organization_id").doUpdateSet({ integration_mode: mode, issuer }),
    )
    .execute();
}

/** Bloqueio de licença em vigor (`getEffectiveBlockMode`): singleton global, restaurado no fim. */
let licenseBefore: { existed: boolean; row?: Record<string, unknown> } | undefined;
async function setLicenseBlock(blockMode: "read_only" | "full_lockout" | null): Promise<void> {
  if (licenseBefore === undefined) {
    const row = await migrator
      .selectFrom("platform_installation_status")
      .select(["block_mode", "license_verified", "license_valid_until"])
      .where("id", "=", "singleton")
      .executeTakeFirst();
    licenseBefore = { existed: row !== undefined, ...(row ? { row } : {}) };
  }
  await migrator
    .insertInto("platform_installation_status")
    .values({ id: "singleton", block_mode: blockMode, license_verified: blockMode !== null })
    .onConflict((oc) =>
      oc.column("id").doUpdateSet({ block_mode: blockMode, license_verified: blockMode !== null }),
    )
    .execute();
}
async function restoreLicense(): Promise<void> {
  if (licenseBefore === undefined) return;
  if (!licenseBefore.existed) {
    await migrator
      .deleteFrom("platform_installation_status")
      .where("id", "=", "singleton")
      .execute();
  } else {
    const row = licenseBefore.row as {
      block_mode: string | null;
      license_verified: boolean;
      license_valid_until: Date | null;
    };
    await migrator
      .updateTable("platform_installation_status")
      .set({
        block_mode: row.block_mode,
        license_verified: row.license_verified,
        license_valid_until: row.license_valid_until
          ? new Date(row.license_valid_until).toISOString()
          : null,
      })
      .where("id", "=", "singleton")
      .execute();
  }
  licenseBefore = undefined;
}

// ===========================================================================================
// 1. Vetores do SDK
// ===========================================================================================

const VECTOR_ORG_A = sdkVectors.keys[0]!.tenantId;
const VECTOR_ORG_B = sdkVectors.keys.find((k) => k.tenantId !== VECTOR_ORG_A)!.tenantId;
/** Vetores de limite: não são do verificador (ver docblock). */
const OUT_OF_SCOPE = new Set([
  "s1.rate_limited_by_ip",
  "s1.body_too_large",
  "s9.rate_limited_by_kid",
]);
/**
 * O `organization_id` do payload só escolhe ONDE procurar o `kid` (RLS por tenant). Chave de outro
 * tenant, ou token que afirma outro tenant, não é encontrada naquele escopo: `TOKEN_INVALID` (401),
 * não `TENANT_MISMATCH` (403). Em ambos a requisição morre antes de qualquer dado; só o código muda.
 */
const TENANT_LOOKUP_IS_SCOPED = new Set(["s3.tenant_claim_other", "s3.key_of_other_tenant"]);

describe("/api/external/cmiam: vetores do SDK (machine-request-vectors.json)", () => {
  beforeAll(async () => {
    await bootApp();
    for (const [id, label] of [
      [VECTOR_ORG_A, "vec-a"],
      [VECTOR_ORG_B, "vec-b"],
    ] as const) {
      await insertOrg(id, label);
      await setMode(id, sdkVectors.default_mode, "https://iam.cliente.example");
    }
    for (const k of sdkVectors.keys) {
      await migrator
        .insertInto("iam_machine_key")
        .values({
          organization_id: k.tenantId,
          kid: k.kid,
          key_class: k.keyClass,
          public_key: k.jwk.x,
          not_before: new Date(k.notBefore * 1000).toISOString(),
          not_after: new Date(k.notAfter * 1000).toISOString(),
          added_by: "vetor-do-sdk",
        })
        .execute();
    }
    // Os tokens dos vetores valem em `now` do vetor: congela só o relógio (Date).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(sdkVectors.now * 1000));
  });

  afterAll(async () => {
    vi.useRealTimers();
    await restoreLicense();
    await app.close();
    await deleteSyntheticOrg(VECTOR_ORG_A);
    await deleteSyntheticOrg(VECTOR_ORG_B);
  });

  for (const c of sdkVectors.cases) {
    if (OUT_OF_SCOPE.has(c.id)) continue;
    it(`${c.id}`, async () => {
      await migrator
        .deleteFrom("iam_machine_jti")
        .where("organization_id", "=", VECTOR_ORG_A)
        .execute();
      await setMode(
        VECTOR_ORG_A,
        c.state.mode ?? sdkVectors.default_mode,
        "https://iam.cliente.example",
      );
      await setLicenseBlock(c.state.license_blocked ? "read_only" : null);
      const token = c.request.authorization.replace(/^Bearer /, "");
      if (c.state.jti_seen) {
        const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"));
        await migrator
          .insertInto("iam_machine_jti")
          .values({
            organization_id: VECTOR_ORG_A,
            jti: payload.jti,
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          })
          .execute();
      }
      const body = Buffer.from(c.request.body_b64u, "base64url");
      const res = await app.inject({
        method: c.request.method as "GET",
        url: c.request.target,
        headers: {
          ...(c.request.authorization ? { authorization: c.request.authorization } : {}),
          ...(body.length > 0 ? { "content-type": "application/json" } : {}),
        },
        ...(body.length > 0 ? { payload: body } : {}),
      });
      const json = res.json();
      if (token.length > 24)
        if (token.length > 24) expect(res.body).not.toContain(token.slice(-24));

      if (c.expect.ok) {
        if (c.expect.route && !(IMPLEMENTED_ROUTES as readonly string[]).includes(c.expect.route)) {
          // Passou pelos 13 passos; a rota é de F4 e este produto a declara indisponível (passo 13).
          expect(res.statusCode).toBe(ERROR_CATALOG.ROUTE_NOT_AVAILABLE.http);
          expect(json.error.code).toBe("ROUTE_NOT_AVAILABLE");
          expect(json.request_jti).toEqual(expect.any(String));
        } else {
          expect(res.statusCode).toBe(200);
          expect(json.result.product).toBe("cmcrm");
          expect(json.request_jti).toEqual(expect.any(String));
        }
        return;
      }
      const code = TENANT_LOOKUP_IS_SCOPED.has(c.id) ? "TOKEN_INVALID" : c.expect.code!;
      expect(json.error.code).toBe(code);
      expect(res.statusCode).toBe(ERROR_CATALOG[code].http);
      expect(json.contract_version).toBe("1");
      // Até o passo 2 o token não foi validado: `request_jti` é nulo (doc 03 §2).
      if (c.step === 1 || c.step === 2) expect(json.request_jti).toBeNull();
    });
  }
});

// ===========================================================================================
// 2. Rotas
// ===========================================================================================

type KeyClass = "read" | "write" | "admin";

interface Ctx {
  org: SyntheticOrg;
  keys: Record<KeyClass, ReturnType<typeof testing.generateEd25519>>;
  admin: SyntheticUser;
  adminExternal: string;
}

async function setupOrg(label: string): Promise<Ctx> {
  const org = await createSyntheticOrg(label);
  await setMode(org.id, "managed");
  const keys = {} as Ctx["keys"];
  for (const cls of ["read", "write", "admin"] as const) {
    const kp = testing.generateEd25519(`maq-${cls}-${org.id.slice(0, 8)}`);
    keys[cls] = kp;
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
  const admin = await createSyntheticUser(
    org,
    `admin-${org.id.slice(0, 6)}@teste.invalid`,
    "org_admin",
  );
  const adminExternal = randomUUID();
  await link(org.id, admin.id, adminExternal);
  return { org, keys, admin, adminExternal };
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

interface Call {
  method: "GET" | "POST";
  target: string;
  scope: string;
  body?: unknown;
  /** Bytes exatos do corpo (para repetir os MESMOS bytes com outro token). */
  rawBody?: string;
  trigger?: string;
  /** `null` = sem `actor_human`; ausente = o administrador do contexto. */
  human?: string | null;
  org?: string;
}

function mint(
  ctx: Ctx,
  cls: KeyClass,
  call: Call,
): { authorization: string; jti: string; body: string | undefined } {
  const body = call.rawBody ?? (call.body === undefined ? undefined : JSON.stringify(call.body));
  const trigger = call.trigger ?? "admin_action";
  const jti = randomUUID();
  const iat = Math.floor(Date.now() / 1000);
  const human = call.human === undefined ? ctx.adminExternal : call.human;
  const claims = {
    iss: "https://iam.teste.invalid",
    aud: "cmcrm",
    organization_id: call.org ?? ctx.org.id,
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
  const key = ctx.keys[cls];
  const token = signJws(
    { alg: "EdDSA", typ: "cmiam-machine+jwt", kid: key.kid },
    claims,
    key.privateKey,
  );
  return { authorization: `Bearer ${token}`, jti, body };
}

async function send(ctx: Ctx, cls: KeyClass, call: Call) {
  const m = mint(ctx, cls, call);
  const res = await app.inject({
    method: call.method,
    url: call.target,
    headers: {
      authorization: m.authorization,
      ...(m.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(m.body === undefined ? {} : { payload: m.body }),
  });
  return { res, json: res.json(), jti: m.jti, authorization: m.authorization };
}

const BASE = "/api/external/cmiam";
const KEY_A = "chave-de-teste-0000000001";

function expectError(
  r: {
    res: { statusCode: number };
    json: { error: { code: string; details: unknown }; contract_version: string };
  },
  code: ErrorCode,
): void {
  expect(r.json.error.code).toBe(code);
  expect(r.res.statusCode).toBe(ERROR_CATALOG[code].http);
  expect(r.json.contract_version).toBe("1");
  expect(r.json.error.details).toEqual(expect.any(Object));
}

async function auditRows(organizationId: string, actionLike: string) {
  return migrator
    .selectFrom("audit_log")
    .selectAll()
    .where("organization_id", "=", organizationId)
    .where("action", "like", actionLike)
    .orderBy("created_at")
    .execute();
}

describe("/api/external/cmiam: R01 e R08", () => {
  let ctx: Ctx;
  let m1: SyntheticUser;
  let m2: SyntheticUser;
  let m3: SyntheticUser;
  let m1Link: string;
  const m1External = randomUUID();
  let lastSession: string;

  const page = (query: string) =>
    send(ctx, "read", {
      method: "GET",
      target: `${BASE}/state/users${query}`,
      scope: "state.read",
      trigger: "reconciliation",
      human: null,
    });

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("m22-r01-r08");
    m1 = await createSyntheticUser(ctx.org, `m1-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    m2 = await createSyntheticUser(ctx.org, `m2-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    m3 = await createSyntheticUser(ctx.org, `m3-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    m1Link = await link(ctx.org.id, m1.id, m1External);
    await migrator
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", m2.id)
      .execute();
    await migrator
      .updateTable("users")
      .set({ status: "removido", removed_at: new Date().toISOString() })
      .where("id", "=", m3.id)
      .execute();
    for (const created of [
      "2026-11-10T10:00:00.000Z",
      "2026-11-17T18:30:00.000Z",
      "2026-11-12T09:00:00.000Z",
    ]) {
      await migrator
        .insertInto("user_sessions")
        .values({
          organization_id: ctx.org.id,
          user_id: m1.id,
          refresh_token_hash: randomUUID(),
          expires_at: "2027-01-01T00:00:00.000Z",
          created_at: created,
        })
        .execute();
    }
    lastSession = "2026-11-17T18:30:00.000Z";
  });

  afterAll(async () => {
    await restoreLicense();
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("sem Authorization: 401 TOKEN_INVALID no envelope, request_jti nulo, nada ecoado", async () => {
    const res = await app.inject({ method: "GET", url: `${BASE}/meta?segredo=QUERY-SEGREDA` });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      contract_version: "1",
      request_jti: null,
      error: { code: "TOKEN_INVALID", message: expect.any(String), retryable: false, details: {} },
    });
    expect(res.body).not.toContain("QUERY-SEGREDA");
  });

  it("R01: metadados no corpo esperado, com getEffectiveBlockMode e as rotas desta onda", async () => {
    const r = await send(ctx, "read", {
      method: "GET",
      target: `${BASE}/meta`,
      scope: "state.read",
      trigger: "system_event",
      human: null,
    });
    expect(r.res.statusCode).toBe(200);
    expect(r.json).toMatchObject({
      contract_version: "1",
      request_jti: r.jti,
      idempotent_replay: false,
    });
    expect(r.json.result).toEqual({
      product: "cmcrm",
      organization_id: ctx.org.id,
      integration_mode: "managed",
      product_license_state: "active",
      supported_contract_versions: ["1"],
      available_routes: ["R01", "R08", "R14", "R15", "R16", "R18"],
      server_time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
    });

    await setLicenseBlock("read_only");
    const blocked = await send(ctx, "read", {
      method: "GET",
      target: `${BASE}/meta`,
      scope: "state.read",
      trigger: "system_event",
      human: null,
    });
    expect(blocked.res.statusCode).toBe(200); // R01 é permitida com a licença bloqueada
    expect(blocked.json.result.product_license_state).toBe("read_only");
    await setLicenseBlock(null);
  });

  it("modos: local fecha a API; frozen só abre R01; preparing abre R08", async () => {
    const meta = () =>
      send(ctx, "read", {
        method: "GET",
        target: `${BASE}/meta`,
        scope: "state.read",
        trigger: "system_event",
        human: null,
      });
    const state = () =>
      send(ctx, "read", {
        method: "GET",
        target: `${BASE}/state/users?limit=1`,
        scope: "state.read",
        trigger: "reconciliation",
        human: null,
      });
    await setMode(ctx.org.id, "local");
    expectError(await meta(), "INTEGRATION_NOT_MANAGED");
    await setMode(ctx.org.id, "frozen");
    const frozen = await meta();
    expect(frozen.res.statusCode).toBe(200);
    expect(frozen.json.result.integration_mode).toBe("frozen");
    expectError(await state(), "INTEGRATION_NOT_MANAGED");
    await setMode(ctx.org.id, "preparing");
    expect((await state()).res.statusCode).toBe(200);
    await setMode(ctx.org.id, "managed");
  });

  it("R08: estado das contas paginado, ordenado por local_user_id, com vínculo e last_session_at", async () => {
    const first = await page("?limit=2");
    expect(first.res.statusCode).toBe(200);
    expect(first.json.result.users).toHaveLength(2);
    expect(first.json.result.next_cursor).toEqual(expect.any(String));
    expect(first.json.result.snapshot_at).toMatch(/Z$/);
    const second = await page(`?limit=2&cursor=${first.json.result.next_cursor}`);
    expect(second.res.statusCode).toBe(200);
    expect(second.json.result.users).toHaveLength(2);
    expect(second.json.result.next_cursor).toBeNull();

    const all = [...first.json.result.users, ...second.json.result.users];
    const ids = all.map((u: { local_user_id: string }) => u.local_user_id);
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids)).toEqual(new Set([ctx.admin.id, m1.id, m2.id, m3.id]));
    const by = (id: string) => all.find((u: { local_user_id: string }) => u.local_user_id === id);

    expect(by(m1.id)).toEqual({
      local_user_id: m1.id,
      external_id: m1External,
      account_link_id: m1Link,
      link_state: "active",
      name: m1.email,
      email: m1.email,
      status: "active",
      is_admin: false,
      is_master_email: false,
      last_session_at: lastSession,
      assignment: { permission_profile_id: expect.any(String), team_id: null },
      parked_item_count: 0,
    });
    expect(by(ctx.admin.id)).toMatchObject({
      link_state: "active",
      external_id: ctx.adminExternal,
      is_admin: true,
      last_session_at: null,
    });
    expect(by(m2.id)).toMatchObject({
      status: "inactive",
      link_state: "none",
      external_id: null,
      account_link_id: null,
    });
    expect(by(m3.id)).toMatchObject({
      status: "removed",
      external_id: null,
      name: null,
      email: null,
    });
    expect(JSON.stringify(all)).not.toContain("password");
  });

  it("R08: limit, parâmetro desconhecido e cursor adulterado ou de outro tenant → VALIDATION_FAILED", async () => {
    for (const q of [
      "?limit=0",
      "?limit=501",
      "?limit=abc",
      "?foo=1",
      "?limit=1&limit=2",
      "?cursor=lixo",
      "?cursor=a.b",
    ]) {
      expectError(await page(q), "VALIDATION_FAILED");
    }
    const good = await page("?limit=1");
    const cursor: string = good.json.result.next_cursor;
    const [payload, mac] = cursor.split(".");
    expectError(await page(`?cursor=${payload}.${mac!.slice(0, -2)}AA`), "VALIDATION_FAILED");
    const forged = Buffer.from(JSON.stringify({ o: randomUUID(), a: ctx.admin.id })).toString(
      "base64url",
    );
    expectError(await page(`?cursor=${forged}.${mac}`), "VALIDATION_FAILED");
  });
});

describe("/api/external/cmiam: R14", () => {
  let ctx: Ctx;
  let free: SyntheticUser;
  let linked: SyntheticUser;
  let removed: SyntheticUser;
  const linkedExternal = randomUUID();

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("m22-r14");
    free = await createSyntheticUser(ctx.org, `free-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    linked = await createSyntheticUser(ctx.org, `lnk-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    removed = await createSyntheticUser(ctx.org, `rem-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    await link(ctx.org.id, linked.id, linkedExternal);
    await migrator
      .updateTable("users")
      .set({ status: "removido", removed_at: new Date().toISOString() })
      .where("id", "=", removed.id)
      .execute();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  const validate = (body: unknown, cls: KeyClass = "read", trigger = "admin_action") =>
    send(ctx, cls, {
      method: "POST",
      target: `${BASE}/account-links/validate`,
      scope: "links.validate",
      body,
      trigger,
    });
  const linksCount = async () =>
    Number(
      (
        await migrator
          .selectFrom("iam_account_link")
          .select((eb) => eb.fn.countAll().as("n"))
          .where("organization_id", "=", ctx.org.id)
          .executeTakeFirstOrThrow()
      ).n,
    );

  it("valida em lote sem gravar: validated e failed por item, com o código do catálogo", async () => {
    const before = await linksCount();
    const r = await validate({
      items: [
        { item_ref: "1", external_id: randomUUID(), local_user_id: free.id },
        { item_ref: "2", external_id: randomUUID(), local_user_id: randomUUID() },
        { item_ref: "3", external_id: randomUUID(), local_user_id: "nao-e-uuid" },
        { item_ref: "4", external_id: randomUUID(), local_user_id: linked.id },
        { item_ref: "5", external_id: linkedExternal, local_user_id: free.id },
        { item_ref: "6", external_id: randomUUID(), local_user_id: removed.id },
      ],
    });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.idempotent_replay).toBe(false);
    const codeOf = (ref: string) =>
      r.json.result.item_result.find((i: { item_ref: string }) => i.item_ref === ref);
    expect(r.json.result.summary).toEqual({ total: 6, succeeded: 1, failed: 5 });
    expect(codeOf("1")).toEqual({ item_ref: "1", outcome: "validated" });
    expect(codeOf("2").error.code).toBe("LOCAL_USER_NOT_FOUND");
    expect(codeOf("3").error.code).toBe("LOCAL_USER_NOT_FOUND");
    expect(codeOf("4").error.code).toBe("LOCAL_USER_ALREADY_LINKED");
    expect(codeOf("5").error.code).toBe("EXTERNAL_ID_CONFLICT");
    expect(codeOf("6").error.code).toBe("USER_TERMINAL");
    expect(codeOf("6")).toMatchObject({ outcome: "failed", error: { retryable: false } });
    expect(await linksCount()).toBe(before);
  });

  it("esquema: item_ref repetido, lote vazio ou de 201, campo desconhecido, external_id fora do formato", async () => {
    const ok = { item_ref: "1", external_id: randomUUID(), local_user_id: free.id };
    expectError(await validate({ items: [ok, { ...ok }] }), "VALIDATION_FAILED");
    expectError(await validate({ items: [] }), "VALIDATION_FAILED");
    expectError(
      await validate({
        items: Array.from({ length: 201 }, (_, i) => ({ ...ok, item_ref: String(i) })),
      }),
      "VALIDATION_FAILED",
    );
    expectError(await validate({ items: [{ ...ok, extra: 1 }] }), "VALIDATION_FAILED");
    expectError(
      await validate({ items: [{ ...ok, external_id: ok.external_id.toUpperCase() }] }),
      "VALIDATION_FAILED",
    );
    expectError(await validate({ items: [ok], idempotency_key: KEY_A }), "VALIDATION_FAILED");
  });

  it("classe errada e gatilho fora da matriz são recusados antes do negócio", async () => {
    const body = { items: [{ item_ref: "1", external_id: randomUUID(), local_user_id: free.id }] };
    expectError(await validate(body, "write"), "SCOPE_DENIED");
    expectError(await validate(body, "admin"), "SCOPE_DENIED");
    expectError(await validate(body, "read", "system_event"), "TRIGGER_NOT_ALLOWED");
  });
});

describe("/api/external/cmiam: R15 e idempotência", () => {
  let ctx: Ctx;
  let m1: SyntheticUser;
  let m2: SyntheticUser;
  let m3: SyntheticUser;
  const ext1 = randomUUID();
  const linkId1 = randomUUID();

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("m22-r15");
    m1 = await createSyntheticUser(ctx.org, `m1-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    m2 = await createSyntheticUser(ctx.org, `m2-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    m3 = await createSyntheticUser(ctx.org, `m3-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    await migrator
      .updateTable("users")
      .set({ status: "removido", removed_at: new Date().toISOString() })
      .where("id", "=", m3.id)
      .execute();
  });

  afterAll(async () => {
    await restoreLicense();
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  const create = (body: unknown, extra: Partial<Call> = {}, cls: KeyClass = "admin") =>
    send(ctx, cls, {
      method: "POST",
      target: `${BASE}/account-links`,
      scope: "links.confirm",
      body,
      ...extra,
    });
  const bodyOf = (key: string, linkId: string, external: string, local: string) => ({
    idempotency_key: key,
    account_link_id: linkId,
    external_id: external,
    local_user_id: local,
  });
  const linkRows = (userId: string) =>
    migrator
      .selectFrom("iam_account_link")
      .selectAll()
      .where("organization_id", "=", ctx.org.id)
      .where("local_user_id", "=", userId)
      .execute();

  it("cria o vínculo ativo, responde o corpo do contrato e audita com ator de máquina e humano", async () => {
    const raw = JSON.stringify(bodyOf(KEY_A, linkId1, ext1, m1.id));
    const r = await create(undefined, { rawBody: raw });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.idempotent_replay).toBe(false);
    expect(r.json.result).toEqual({
      outcome: "created",
      account_link_id: linkId1,
      link_state: "active",
      external_id: ext1,
      local_user_id: m1.id,
      linked_at: expect.stringMatching(/Z$/),
    });
    const rows = await linkRows(m1.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      account_link_id: linkId1,
      external_id: ext1,
      status: "active",
    });

    const audit = await auditRows(ctx.org.id, "cmiam.link.create");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actor_service: "cmiam",
      actor_user_id: ctx.admin.id,
      entity_table: "iam_account_link",
      entity_id: linkId1,
    });
    expect(audit[0]!.changes).toMatchObject({
      actor_machine: { system: "cmiam", component: "teste", trigger: "admin_action" },
      actor_human: { external_id: ctx.adminExternal },
      scope: "links.confirm",
      jti: r.jti,
      idempotency_key: KEY_A,
      route: "R15",
      result: "created",
    });
    expect(JSON.stringify(audit[0]!.changes)).not.toContain("@teste.invalid");

    // Repetição: MESMOS bytes, novo JWS e novo jti → mesmo resultado, replay, nenhum efeito.
    const again = await create(undefined, { rawBody: raw });
    expect(again.res.statusCode).toBe(200);
    expect(again.json.idempotent_replay).toBe(true);
    expect(again.json.result).toEqual(r.json.result);
    expect(again.json.request_jti).not.toBe(r.json.request_jti);
    expect(await linkRows(m1.id)).toHaveLength(1);
    expect(await auditRows(ctx.org.id, "cmiam.link.create")).toHaveLength(1);

    // Mesma chave, corpo diferente → 409 e alerta auditado; nada muda.
    const reused = await create(bodyOf(KEY_A, randomUUID(), randomUUID(), m2.id));
    expectError(reused, "IDEMPOTENCY_KEY_REUSED");
    expect(await linkRows(m2.id)).toHaveLength(0);
    expect(await auditRows(ctx.org.id, "cmiam.refused.idempotency_key_reused")).toHaveLength(1);

    // O registro de idempotência guarda só identificadores (nada de nome nem e-mail).
    const stored = await migrator
      .selectFrom("iam_applied_operation")
      .selectAll()
      .where("organization_id", "=", ctx.org.id)
      .where("idempotency_key", "=", KEY_A)
      .executeTakeFirstOrThrow();
    expect(stored.status).toBe("completed");
    expect(JSON.stringify(stored.item_result)).not.toContain("@");
  });

  it("conflitos e estados: já vinculada, external_id, id do vínculo, terminal, inexistente", async () => {
    expectError(
      await create(bodyOf("chave-conf-00000000-01", randomUUID(), randomUUID(), m1.id)),
      "LOCAL_USER_ALREADY_LINKED",
    );
    expectError(
      await create(bodyOf("chave-conf-00000000-02", randomUUID(), ext1, m2.id)),
      "EXTERNAL_ID_CONFLICT",
    );
    expectError(
      await create(bodyOf("chave-conf-00000000-03", linkId1, randomUUID(), m2.id)),
      "ACCOUNT_LINK_CONFLICT",
    );
    expectError(
      await create(bodyOf("chave-conf-00000000-04", randomUUID(), randomUUID(), m3.id)),
      "USER_TERMINAL",
    );
    expectError(
      await create(bodyOf("chave-conf-00000000-05", randomUUID(), randomUUID(), randomUUID())),
      "LOCAL_USER_NOT_FOUND",
    );
    expect(await linkRows(m2.id)).toHaveLength(0);
    // Erro que depende de estado NÃO prende a chave: a mesma chave, com o estado corrigido, executa.
    const retry = await create(bodyOf("chave-conf-00000000-03", randomUUID(), randomUUID(), m2.id));
    expect(retry.res.statusCode).toBe(200);
    expect(retry.json.idempotent_replay).toBe(false);
    expect(await linkRows(m2.id)).toHaveLength(1);
  });

  it("actor_human que não é administrador vinculado: ACTOR_NOT_PRODUCT_ADMIN, auditado, nada gravado", async () => {
    const stranger = randomUUID();
    const r = await create(bodyOf("chave-adm-00000000-01", randomUUID(), randomUUID(), m3.id), {
      human: stranger,
    });
    expectError(r, "ACTOR_NOT_PRODUCT_ADMIN");
    const audit = await auditRows(ctx.org.id, "cmiam.refused.actor_not_product_admin");
    expect(audit).toHaveLength(1);
    expect(audit[0]!.changes).toMatchObject({
      actor_human: { external_id: stranger },
      result: "refused",
      error_code: "ACTOR_NOT_PRODUCT_ADMIN",
    });
  });

  it("esquema, token repetido, classe errada, gatilho e licença", async () => {
    const good = bodyOf("chave-esq-00000000-01", randomUUID(), randomUUID(), m3.id);
    expectError(await create({ ...good, idempotency_key: undefined }), "VALIDATION_FAILED");
    expectError(await create({ ...good, idempotency_key: "curta" }), "VALIDATION_FAILED");
    expectError(await create({ ...good, extra: 1 }), "VALIDATION_FAILED");
    expectError(await create({ ...good, external_id: "XYZ" }), "VALIDATION_FAILED");
    expectError(await create(good, {}, "write"), "SCOPE_DENIED");
    expectError(
      await create(good, { trigger: "directory_sync", human: null }),
      "TRIGGER_NOT_ALLOWED",
    );

    // O MESMO token duas vezes: o `jti` já gravado barra a segunda (replay), mesmo com a primeira falha.
    const m = mint(ctx, "admin", {
      method: "POST",
      target: `${BASE}/account-links`,
      scope: "links.confirm",
      body: good,
    });
    const hit = () =>
      app.inject({
        method: "POST",
        url: `${BASE}/account-links`,
        headers: { authorization: m.authorization, "content-type": "application/json" },
        payload: m.body!,
      });
    const first = await hit();
    const second = await hit();
    expect(first.statusCode).not.toBe(401);
    expect(second.statusCode).toBe(401);
    expect(second.json().error.code).toBe("TOKEN_REPLAYED");

    await setLicenseBlock("full_lockout");
    expectError(
      await create(bodyOf("chave-lic-00000000-01", randomUUID(), randomUUID(), m3.id)),
      "LICENSE_SUSPENDED",
    );
    await setLicenseBlock(null);
  });

  it("chave em andamento com lease válida: 409 IDEMPOTENCY_IN_PROGRESS com Retry-After", async () => {
    const key = "chave-andamento-00000001";
    const raw = JSON.stringify(bodyOf(key, randomUUID(), randomUUID(), m3.id));
    const target = `${BASE}/account-links`;
    const store = new PgIdempotencyStore(db as never, ctx.org.id);
    const began = await store.begin(
      key,
      requestFingerprint({ htm: "POST", htp: target, bodySha256: sha256b64u(Buffer.from(raw)) }),
      60_000,
    );
    expect(began).toEqual({ kind: "acquired", fencingToken: "1" });
    const r = await create(undefined, { rawBody: raw });
    expectError(r, "IDEMPOTENCY_IN_PROGRESS");
    expect(r.json.error.retryable).toBe(true);
    expect(Number(r.res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
  });

  it("lease vencida: retomada com fencing_token maior; a execução antiga não consegue gravar", async () => {
    const store = new PgIdempotencyStore(db as never, ctx.org.id);
    const fp = requestFingerprint({ htm: "POST", htp: "/x", bodySha256: "abc" });
    const key = "chave-fencing-0000000001";
    expect(await store.begin(key, fp, 60_000)).toEqual({ kind: "acquired", fencingToken: "1" });
    expect(await store.begin(key, fp, 60_000)).toMatchObject({ kind: "in_progress" });
    expect(
      await store.begin(
        key,
        requestFingerprint({ htm: "POST", htp: "/y", bodySha256: "abc" }),
        60_000,
      ),
    ).toEqual({ kind: "reused" });
    await migrator
      .updateTable("iam_applied_operation")
      .set({ lease_expires_at: new Date(Date.now() - 1000).toISOString() })
      .where("organization_id", "=", ctx.org.id)
      .where("idempotency_key", "=", key)
      .execute();
    expect(await store.begin(key, fp, 60_000)).toEqual({ kind: "acquired", fencingToken: "2" });
    const outcome = { kind: "result", status: 200, result: { outcome: "created" } } as const;
    expect(await store.complete(key, "1", outcome)).toBe(false);
    expect(await store.complete(key, "2", outcome)).toBe(true);
    expect(await store.begin(key, fp, 60_000)).toEqual({ kind: "done", outcome });
    // release só vale para o dono da lease e só enquanto em andamento.
    await store.release(key, "2");
    expect(await store.begin(key, fp, 60_000)).toMatchObject({ kind: "done" });
  });
});

describe("/api/external/cmiam: R16", () => {
  let ctx: Ctx;
  let m1: SyntheticUser;
  let other: SyntheticUser;
  const m1External = randomUUID();
  let m1Link: string;

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("m22-r16");
    m1 = await createSyntheticUser(ctx.org, `m1-${ctx.org.id.slice(0, 6)}@teste.invalid`);
    other = await createSyntheticUser(
      ctx.org,
      `adm2-${ctx.org.id.slice(0, 6)}@teste.invalid`,
      "org_admin",
    );
    m1Link = await link(ctx.org.id, m1.id, m1External);
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  const revoke = (
    linkId: string,
    body: unknown,
    extra: Partial<Call> = {},
    cls: KeyClass = "admin",
  ) =>
    send(ctx, cls, {
      method: "POST",
      target: `${BASE}/account-links/${linkId}/revoke`,
      scope: "links.revoke",
      body,
      ...extra,
    });
  const session = async (userId: string) => {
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
  };
  const sessionRow = (id: string) =>
    migrator
      .selectFrom("user_sessions")
      .select(["revoked_at", "revoked_reason"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  it("apaga o vínculo, revoga as sessões da conta (só a chamada) e audita; repetição é replay", async () => {
    const s1 = await session(m1.id);
    const s2 = await session(m1.id);
    const sOther = await session(other.id);
    const raw = JSON.stringify({
      idempotency_key: "chave-rev-0000000000001",
      reason_code: "admin",
    });
    const r = await revoke(m1Link, undefined, { rawBody: raw });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result).toEqual({ outcome: "updated", account_link_id: m1Link });
    expect(
      await migrator
        .selectFrom("iam_account_link")
        .select("account_link_id")
        .where("account_link_id", "=", m1Link)
        .execute(),
    ).toHaveLength(0);
    for (const s of [s1, s2]) {
      const row = await sessionRow(s);
      expect(row.revoked_at).not.toBeNull();
      expect(row.revoked_reason).toBe("vinculo-revogado");
    }
    expect((await sessionRow(sOther)).revoked_at).toBeNull();

    const audit = await auditRows(ctx.org.id, "cmiam.link.revoke");
    expect(audit).toHaveLength(1);
    expect(audit[0]!.changes).toMatchObject({
      route: "R16",
      scope: "links.revoke",
      jti: r.jti,
      reason_code: "admin",
      external_id: m1External,
      local_user_id: m1.id,
      actor_human: { external_id: ctx.adminExternal },
    });

    const again = await revoke(m1Link, undefined, { rawBody: raw });
    expect(again.res.statusCode).toBe(200);
    expect(again.json.idempotent_replay).toBe(true);
    expect(again.json.result).toEqual(r.json.result);
    expect(await auditRows(ctx.org.id, "cmiam.link.revoke")).toHaveLength(1);
  });

  it("vínculo inexistente, motivo inválido, campo desconhecido e classe errada", async () => {
    const body = { idempotency_key: "chave-rev-0000000000002", reason_code: "admin" };
    expectError(await revoke(randomUUID(), body), "ACCOUNT_LINK_NOT_FOUND");
    expectError(await revoke(m1Link, { ...body, reason_code: "outro" }), "VALIDATION_FAILED");
    expectError(await revoke(m1Link, { ...body, extra: 1 }), "VALIDATION_FAILED");
    expectError(await revoke(m1Link, body, {}, "write"), "SCOPE_DENIED");
  });

  it("LAST_ADMIN_PROTECTED: o último administrador que só entra pelo vínculo não pode perdê-lo", async () => {
    const adminLink = (
      await migrator
        .selectFrom("iam_account_link")
        .select("account_link_id")
        .where("local_user_id", "=", ctx.admin.id)
        .executeTakeFirstOrThrow()
    ).account_link_id;
    // `other` é org_admin ativo, mas sem vínculo e sem senha: não conta como quem consegue entrar.
    const sAdmin = await session(ctx.admin.id);
    const refused = await revoke(adminLink, {
      idempotency_key: "chave-rev-0000000000003",
      reason_code: "admin",
    });
    expectError(refused, "LAST_ADMIN_PROTECTED");
    expect((await sessionRow(sAdmin)).revoked_at).toBeNull();
    expect(
      await migrator
        .selectFrom("iam_account_link")
        .select("account_link_id")
        .where("account_link_id", "=", adminLink)
        .execute(),
    ).toHaveLength(1);
    expect(await auditRows(ctx.org.id, "cmiam.refused.last_admin_protected")).toHaveLength(1);

    // Com um segundo administrador que consegue entrar (vínculo ativo), a revogação passa.
    await link(ctx.org.id, other.id, randomUUID());
    const ok = await revoke(adminLink, {
      idempotency_key: "chave-rev-0000000000003",
      reason_code: "product_removed",
    });
    expect(ok.res.statusCode).toBe(200);
    expect(ok.json.result.outcome).toBe("updated");
    expect((await sessionRow(sAdmin)).revoked_reason).toBe("vinculo-revogado");
  });
});

describe("/api/external/cmiam: R18", () => {
  let ctx: Ctx;

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("m22-r18");
  });

  afterAll(async () => {
    await restoreLicense();
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  const notify = (body: unknown, cls: KeyClass = "write") =>
    send(ctx, cls, {
      method: "POST",
      target: `${BASE}/notify`,
      scope: "notify.send",
      body,
      trigger: "system_event",
      human: null,
    });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

  it("jwks_changed: accepted, gancho chamado uma vez; repetição na janela de 10 s não tem efeito", async () => {
    jwksSpy.invalidate.mockClear();
    const first = await notify({ type: "jwks_changed" });
    expect(first.res.statusCode).toBe(200);
    expect(first.json.result).toEqual({ outcome: "accepted" });
    expect(first.json.idempotent_replay).toBe(false);
    await tick();
    expect(jwksSpy.invalidate).toHaveBeenCalledTimes(1);
    expect(jwksSpy.invalidate).toHaveBeenCalledWith(ctx.org.id);

    const again = await notify({ type: "jwks_changed" });
    expect(again.res.statusCode).toBe(200);
    expect(again.json.result).toEqual({ outcome: "accepted" });
    await tick();
    expect(jwksSpy.invalidate).toHaveBeenCalledTimes(1);

    // O tipo é uma janela própria; e nenhum dos dois grava estado (R18 não escreve).
    const events = await notify({ type: "security_events_available" });
    expect(events.json.result).toEqual({ outcome: "accepted" });
    await tick();
    expect(jwksSpy.invalidate).toHaveBeenCalledTimes(1);
    expect(
      await migrator
        .selectFrom("iam_applied_operation")
        .select("idempotency_key")
        .where("organization_id", "=", ctx.org.id)
        .execute(),
    ).toHaveLength(0);
  });

  it("corpo fora do esquema, classe errada e licença bloqueada (R18 continua permitida)", async () => {
    expectError(await notify({ type: "outro" }), "VALIDATION_FAILED");
    expectError(
      await notify({ type: "jwks_changed", idempotency_key: KEY_A }),
      "VALIDATION_FAILED",
    );
    expectError(await notify({}), "VALIDATION_FAILED");
    expectError(await notify({ type: "jwks_changed" }, "admin"), "SCOPE_DENIED");
    await setLicenseBlock("read_only");
    const r = await notify({ type: "security_events_available" });
    expect(r.res.statusCode).toBe(200);
    await setLicenseBlock(null);
  });

  it("rotas de F4 respondem ROUTE_NOT_AVAILABLE depois de autenticar (R17 incluída)", async () => {
    const r = await send(ctx, "write", {
      method: "POST",
      target: `${BASE}/users/provision`,
      scope: "users.provision",
      body: { idempotency_key: KEY_A, items: [] },
    });
    expectError(r, "ROUTE_NOT_AVAILABLE");
  });
});
