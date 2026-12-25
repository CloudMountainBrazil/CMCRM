import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ERROR_CATALOG, sha256b64u, signJws, testing, type ErrorCode } from "@cmiam/product-sdk";
import { sql } from "kysely";
import { createDb, createPool } from "db";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { addKey } from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * Primeiro administrador pela tela (CMIaM ESPEC-PRIMEIRO-ADMIN, contrato 2B §9): R02/R05 com
 * `first_admin` pelo HTTP real da porta de máquina, numa organização que nasceu integrada.
 */

const migrator = getMigratorDb();
const BASE = "/api/external/cmiam";
let app: NestFastifyApplication;
let auth: AuthService;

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
  auth = moduleRef.get(AuthService);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

interface Ctx {
  org: SyntheticOrg;
  write: ReturnType<typeof testing.generateEd25519>;
  adminKey: ReturnType<typeof testing.generateEd25519>;
  /** O administrador da instalação do CMIaM: não tem conta no produto. */
  adminExternal: string;
}

async function setupOrg(porta: "open" | null): Promise<Ctx> {
  const org = await createSyntheticOrg("primeiro-admin");
  await sql`
    insert into iam_integration (organization_id, integration_mode, issuer, first_admin)
    values (${org.id}, 'managed', 'https://iam.teste.invalid', ${porta})
  `.execute(migrator);
  const keys = {} as Record<"write" | "admin", ReturnType<typeof testing.generateEd25519>>;
  for (const keyClass of ["write", "admin"] as const) {
    keys[keyClass] = testing.generateEd25519(`maq-${keyClass}-${org.id.slice(0, 8)}`);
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
  return { org, write: keys.write, adminKey: keys.admin, adminExternal: randomUUID() };
}

interface Call {
  method?: "POST";
  target: string;
  scope: string;
  body: unknown;
  keyClass?: "write" | "admin";
  trigger?: string;
  /** `null` = sem `actor_human`; ausente = o administrador do contexto. */
  human?: string | null;
}

async function send(ctx: Ctx, call: Call) {
  const body = JSON.stringify(call.body);
  const trigger = call.trigger ?? "admin_action";
  const human = call.human === undefined ? ctx.adminExternal : call.human;
  const key = call.keyClass === "admin" ? ctx.adminKey : ctx.write;
  const iat = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "https://iam.teste.invalid",
    aud: "cmcrm",
    organization_id: ctx.org.id,
    iat,
    exp: iat + 60,
    jti: randomUUID(),
    contract_version: "1",
    scope: call.scope,
    license_state: "active",
    htm: call.method ?? "PUT",
    htp: call.target,
    body_sha256: sha256b64u(Buffer.from(body)),
    actor_machine: { system: "cmiam", component: "teste", trigger },
    actor_human: trigger === "admin_action" ? { external_id: human } : null,
  };
  const token = signJws(
    { alg: "EdDSA", typ: "cmiam-machine+jwt", kid: key.kid },
    claims,
    key.privateKey,
  );
  const res = await app.inject({
    method: call.method ?? "PUT",
    url: call.target,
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

let seq = 0;
const nextKey = () => `primeiro-chave-de-teste-${String(++seq).padStart(8, "0")}`;

interface Pessoa {
  external: string;
  linkId: string;
  email: string;
}
const pessoa = (): Pessoa => ({
  external: randomUUID(),
  linkId: randomUUID(),
  email: `p-${randomUUID().slice(0, 8)}@teste.invalid`,
});

const item = (p: Pessoa) => ({
  item_ref: "1",
  external_id: p.external,
  account_link_id: p.linkId,
  email: p.email,
  name: "Pessoa Escolhida",
  assignment: { permission_profile_id: null, team_id: null },
});

function criar(ctx: Ctx, p: Pessoa, replaces: string | null, extra: Partial<Call> = {}) {
  return send(ctx, {
    method: "POST",
    target: `${BASE}/users/provision`,
    scope: "users.provision",
    body: { idempotency_key: nextKey(), items: [item(p)], first_admin: { replaces } },
    ...extra,
  });
}

function promover(ctx: Ctx, p: Pessoa, replaces: string | null, extra: Partial<Call> = {}) {
  return send(ctx, {
    target: `${BASE}/users/${p.external}/admin`,
    scope: "users.assign_admin",
    keyClass: "admin",
    body: { idempotency_key: nextKey(), is_admin: true, first_admin: { replaces } },
    ...extra,
  });
}

const resultado = (r: Awaited<ReturnType<typeof send>>) => r.json.result.item_result[0];

const contas = (ctx: Ctx) =>
  migrator
    .selectFrom("users")
    .select(["id", "email", "role", "status"])
    .where("organization_id", "=", ctx.org.id)
    .execute();
const conta = async (ctx: Ctx, p: Pessoa) => (await contas(ctx)).find((u) => u.email === p.email);
const porta = (ctx: Ctx) =>
  migrator
    .selectFrom("iam_integration")
    .select(["first_admin", "first_admin_external_id"])
    .where("organization_id", "=", ctx.org.id)
    .executeTakeFirstOrThrow();
const trilha = (ctx: Ctx, action: string) =>
  migrator
    .selectFrom("audit_log")
    .select("changes")
    .where("organization_id", "=", ctx.org.id)
    .where("action", "=", action)
    .execute();

/** A primeira entrada da pessoa: o mesmo caminho que o callback do CMIaM usa. */
async function entrar(ctx: Ctx, p: Pessoa) {
  const u = (await conta(ctx, p))!;
  return auth.abrirSessaoCmiam(u.id, ctx.org.id, `csid-${randomUUID()}`, {
    ip: null,
    userAgent: null,
  });
}

describe("/api/external/cmiam: primeiro administrador", () => {
  let ctx: Ctx;
  beforeAll(bootApp);
  afterAll(async () => {
    await app.close();
    await closeTestDbConnections();
  });
  beforeEach(async () => {
    ctx = await setupOrg("open");
  });
  afterEach(async () => {
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("escolhe, promove, e a repetição não muda nada; a entrada fecha a porta para sempre", async () => {
    const a = pessoa();
    expect(resultado(await criar(ctx, a, null)).outcome).toBe("created");
    expect((await porta(ctx)).first_admin_external_id).toBe(a.external);
    const r = await promover(ctx, a, null, { human: a.external });
    expect(r.json.result.outcome).toBe("updated");
    expect(await conta(ctx, a)).toMatchObject({ role: "org_admin", status: "ativo" });

    expect(resultado(await criar(ctx, a, null)).outcome).toBe("unchanged");
    expect((await promover(ctx, a, null)).json.result.outcome).toBe("unchanged");
    expect(await contas(ctx)).toHaveLength(1);
    const reservas = await trilha(ctx, "cmiam.first_admin.reserve");
    expect(reservas).toHaveLength(1);
    expect(JSON.stringify(reservas[0]!.changes)).toContain(ctx.adminExternal);

    await entrar(ctx, a);
    expect((await porta(ctx)).first_admin).toBe("closed");
    expect(await trilha(ctx, "iam.first_admin_closed")).toHaveLength(1);

    const depois = await criar(ctx, pessoa(), null);
    expect(resultado(depois).error).toMatchObject({
      code: "ACTOR_NOT_PRODUCT_ADMIN",
      details: { reason: "first_admin_closed" },
    });
    // nem revogando e eliminando o primeiro
    await migrator.deleteFrom("users").where("organization_id", "=", ctx.org.id).execute();
    expect(resultado(await criar(ctx, pessoa(), null)).error.details.reason).toBe(
      "first_admin_closed",
    );
    const promocao = await promover(ctx, a, null);
    expectError(promocao, "ACTOR_NOT_PRODUCT_ADMIN");
    expect(promocao.json.error.details.reason).toBe("first_admin_closed");
    expect((await trilha(ctx, "cmiam.refused.actor_not_product_admin")).length).toBeGreaterThan(0);
  });

  it("dois primeiros ao mesmo tempo: só um vence", async () => {
    const [a, b] = [pessoa(), pessoa()];
    const rs = await Promise.all([criar(ctx, a, null), criar(ctx, b, null)]);
    const outcomes = rs.map((r) => resultado(r).outcome).sort();
    expect(outcomes).toEqual(["created", "failed"]);
    expect(await contas(ctx)).toHaveLength(1);
    const perdeu = rs.map(resultado).find((i) => i.outcome === "failed");
    expect(perdeu.error.details.reason).toBe("first_admin_pending");
    expect(perdeu.error.details.pending_external_id).toBe(
      (await porta(ctx)).first_admin_external_id,
    );
  });

  it("troca: replaces errado recusa; o certo derruba a anterior, que volta se for escolhida de novo", async () => {
    const [a, b] = [pessoa(), pessoa()];
    await criar(ctx, a, null);
    await promover(ctx, a, null);

    expect(resultado(await criar(ctx, b, randomUUID())).error.details).toMatchObject({
      reason: "first_admin_pending",
      pending_external_id: a.external,
    });
    expect(await contas(ctx)).toHaveLength(1);

    expect(resultado(await criar(ctx, b, a.external)).outcome).toBe("created");
    await promover(ctx, b, a.external);
    expect(await conta(ctx, a)).toMatchObject({ role: "member", status: "inativo" });
    expect(await conta(ctx, b)).toMatchObject({ role: "org_admin", status: "ativo" });
    expect(await trilha(ctx, "cmiam.first_admin.replace")).toHaveLength(1);
    await expect(entrar(ctx, a)).rejects.toThrow();

    await promover(ctx, a, b.external);
    expect(await conta(ctx, a)).toMatchObject({ role: "org_admin", status: "ativo" });
    expect(await conta(ctx, b)).toMatchObject({ role: "member", status: "inativo" });
  });

  it("e-mail já usado não reserva nem troca", async () => {
    const [a, b] = [pessoa(), pessoa()];
    await criar(ctx, a, null);
    b.email = a.email;
    expect(resultado(await criar(ctx, b, a.external)).error.code).toBe("EMAIL_CONFLICT");
    expect((await porta(ctx)).first_admin_external_id).toBe(a.external);
  });

  it("com a porta aberta a reservada não age como administradora e ninguém se declara sozinho", async () => {
    const [a, b] = [pessoa(), pessoa()];
    await criar(ctx, a, null);
    await promover(ctx, a, null);
    await send(ctx, {
      method: "POST",
      target: `${BASE}/users/provision`,
      scope: "users.provision",
      body: { idempotency_key: nextKey(), items: [item(b)] },
    });
    // sem `first_admin`, o autor precisa ser administrador que já entrou
    for (const human of [ctx.adminExternal, a.external, b.external]) {
      const r = await send(ctx, {
        target: `${BASE}/users/${b.external}/admin`,
        scope: "users.assign_admin",
        keyClass: "admin",
        body: { idempotency_key: nextKey(), is_admin: true },
        human,
      });
      expectError(r, "ACTOR_NOT_PRODUCT_ADMIN");
    }
    expect((await conta(ctx, b))!.role).toBe("member");
  });

  it("recusa: sincronização de diretório, sem autor, sem assinatura, chave errada, lote e is_admin false", async () => {
    const a = pessoa();
    expectError(await criar(ctx, a, null, { trigger: "directory_sync" }), "TRIGGER_NOT_ALLOWED");
    expectError(await criar(ctx, a, null, { human: null }), "TOKEN_INVALID");
    expectError(
      await send(ctx, {
        method: "POST",
        target: `${BASE}/users/provision`,
        scope: "users.provision",
        body: {
          idempotency_key: nextKey(),
          items: [item(a), item(pessoa())],
          first_admin: { replaces: null },
        },
      }),
      "VALIDATION_FAILED",
    );
    const semAssinatura = await app.inject({
      method: "POST",
      url: `${BASE}/users/provision`,
      payload: { idempotency_key: nextKey(), items: [item(a)], first_admin: { replaces: null } },
    });
    expect(semAssinatura.statusCode).toBe(401);
    const outro = await setupOrg("open");
    const alheia = await send(
      { ...ctx, write: outro.write },
      {
        method: "POST",
        target: `${BASE}/users/provision`,
        scope: "users.provision",
        body: { idempotency_key: nextKey(), items: [item(a)], first_admin: { replaces: null } },
      },
    );
    expect([401, 403]).toContain(alheia.res.statusCode);
    await deleteSyntheticOrg(outro.org.id);
    // classe `write` não concede administração
    const classe = await promover(ctx, a, null, { keyClass: "write" });
    expect(classe.res.statusCode).toBeGreaterThanOrEqual(400);
    expectError(
      await promover(ctx, a, null, {
        body: { idempotency_key: nextKey(), is_admin: false, first_admin: { replaces: null } },
      }),
      "VALIDATION_FAILED",
    );
    expect(await contas(ctx)).toHaveLength(0);
    expect((await porta(ctx)).first_admin_external_id).toBeNull();
  });

  it("a instalação nova não passa por `mode`: a primeira chave traz o emissor", async () => {
    await migrator
      .updateTable("iam_integration")
      .set({ issuer: null })
      .where("organization_id", "=", ctx.org.id)
      .execute();
    const iam = createDb(createPool(process.env.IAM_ADMIN_DATABASE_URL!, 1));
    const chave = testing.generateEd25519(`nova-${ctx.org.id.slice(0, 8)}`);
    const entrada = { keyClass: "read", jwk: chave.publicJwk, kid: chave.kid };
    try {
      await expect(addKey(iam, ctx.org.id, entrada, "teste")).rejects.toThrow(/--issuer/);
      await addKey(iam, ctx.org.id, { ...entrada, issuer: "https://iam.teste.invalid" }, "teste");
    } finally {
      await iam.destroy();
    }
    const linha = await migrator
      .selectFrom("iam_integration")
      .select("issuer")
      .where("organization_id", "=", ctx.org.id)
      .executeTakeFirstOrThrow();
    expect(linha.issuer).toBe("https://iam.teste.invalid");
  });

  it("instalação que já existia: nada muda, sem a marca de porta aberta e first_admin recusado", async () => {
    const antiga = await setupOrg(null);
    try {
      const r = await criar(antiga, pessoa(), null);
      expect(resultado(r).error.details.reason).toBe("first_admin_closed");
      expect(await contas(antiga)).toHaveLength(0);
      await expect(
        sql`update iam_integration set first_admin = 'open' where organization_id = ${antiga.org.id}`.execute(
          migrator,
        ),
      ).rejects.toThrow(/só fecha/);
    } finally {
      await deleteSyntheticOrg(antiga.org.id);
    }
  });
});
