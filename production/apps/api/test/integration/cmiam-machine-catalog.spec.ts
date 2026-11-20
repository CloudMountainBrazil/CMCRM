import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  ERROR_CATALOG,
  computeEntryVersion,
  sha256b64u,
  signJws,
  testing,
  type ErrorCode,
} from "@cmiam/product-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import { PermissionProfilesService } from "../../src/modules/permissions/permission-profiles.service.js";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticTask,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F4 do CMIaM, C4 — R10 a R13 (catálogo de perfis e equipes) pelo HTTP real da porta de máquina, mais
 * as regras compartilhadas com o caminho humano (slug 409, gestor da equipe, exclusão de equipe com
 * metas). Vetores: CMIaM `docs/03-api-de-maquina.md` (R10 a R13, §6, §12 itens 16 e 26) e
 * `docs/05-catalogo-perfis-papeis.md` (§6 e §7).
 */

const migrator = getMigratorDb();
const BASE = "/api/external/cmiam/catalog";
let app: NestFastifyApplication;
let users: UsersTeamsService;
let profiles: PermissionProfilesService;
let tasks: TasksService;

afterAll(async () => {
  await closeTestDbConnections();
});

async function bootApp(): Promise<void> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      AuthModule,
      CmiamIntegrationModule,
      UsersTeamsModule,
      TasksModule,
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
  users = moduleRef.get(UsersTeamsService);
  profiles = moduleRef.get(PermissionProfilesService, { strict: false });
  tasks = moduleRef.get(TasksService, { strict: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

type Key = ReturnType<typeof testing.generateEd25519>;
interface Ctx {
  org: SyntheticOrg;
  keys: Record<"read" | "write" | "admin", Key>;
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
  const keys = {} as Ctx["keys"];
  for (const keyClass of ["read", "write", "admin"] as const) {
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
  const tag = org.id.slice(0, 6);
  const admin = await createSyntheticUser(org, `admin-${tag}@teste.invalid`, "org_admin");
  const adminExternal = randomUUID();
  await link(org.id, admin.id, adminExternal);
  return { org, keys, admin, adminExternal, tag };
}

interface Call {
  method: "GET" | "POST" | "PATCH" | "PUT";
  target: string;
  scope: string;
  body?: unknown;
  keyClass?: "read" | "write" | "admin";
  /** `undefined` = o administrador do contexto; um UUID sem vínculo = autor que NÃO é administrador. */
  human?: string;
}

async function send(ctx: Ctx, call: Call) {
  const body = call.body === undefined ? "" : JSON.stringify(call.body);
  const human = call.human ?? ctx.adminExternal;
  const key = ctx.keys[call.keyClass ?? (call.method === "GET" ? "read" : "admin")];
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
    htm: call.method,
    htp: call.target,
    body_sha256: sha256b64u(Buffer.from(body)),
    actor_machine: { system: "cmiam", component: "teste", trigger: "admin_action" },
    actor_human: { external_id: human },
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
    ...(body === "" ? {} : { payload: body }),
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

const readCatalog = (ctx: Ctx) => send(ctx, { method: "GET", target: BASE, scope: "catalog.read" });
const create = (ctx: Ctx, kind: string, entry: Record<string, unknown>, human?: string) =>
  send(ctx, {
    method: "POST",
    target: `${BASE}/${kind}`,
    scope: "catalog.write",
    body: { idempotency_key: nextKey("cat"), entry },
    human,
  });
const edit = (
  ctx: Ctx,
  kind: string,
  id: string,
  expected: string,
  changes: Record<string, unknown>,
  human?: string,
) =>
  send(ctx, {
    method: "PATCH",
    target: `${BASE}/${kind}/${id}`,
    scope: "catalog.write",
    body: { idempotency_key: nextKey("cat"), expected_entry_version: expected, changes },
    human,
  });
const remove = (ctx: Ctx, kind: string, id: string, expected: string, human?: string) =>
  send(ctx, {
    method: "POST",
    target: `${BASE}/${kind}/${id}/delete`,
    scope: "catalog.write",
    body: { idempotency_key: nextKey("cat"), expected_entry_version: expected },
    human,
  });

interface CatalogEntry {
  kind: string;
  catalog_id: string;
  entry_version: string;
  assigned_count: number;
  [k: string]: unknown;
}
async function entryOf(ctx: Ctx, id: string): Promise<CatalogEntry> {
  const entries = (await readCatalog(ctx)).json.result.entries as CatalogEntry[];
  const found = entries.find((e) => e.catalog_id === id);
  if (!found) throw new Error(`entrada ${id} ausente em R10`);
  return found;
}

const profileRow = (id: string) =>
  migrator.selectFrom("permission_profiles").selectAll().where("id", "=", id).executeTakeFirst();
const audits = (orgId: string, action: string) =>
  migrator
    .selectFrom("audit_log")
    .selectAll()
    .where("organization_id", "=", orgId)
    .where("action", "=", action)
    .execute();
const alertsFor = (orgId: string, sourceId: string) =>
  migrator
    .selectFrom("notifications")
    .selectAll()
    .where("organization_id", "=", orgId)
    .where("source_id", "=", sourceId)
    .execute();

/** Cria o perfil de sistema (`assignProfileBySlug` o semeia e rebaixa o usuário a `member`: por isso um usuário descartável). */
async function seedSystemProfile(ctx: Ctx, slug: string) {
  const throwaway = await createSyntheticUser(ctx.org, `${slug}-${ctx.tag}@teste.invalid`);
  await assignProfileBySlug(ctx.org, throwaway.id, slug);
}

async function makeProfile(ctx: Ctx, slug: string, capabilities: string[], name = slug) {
  return migrator
    .insertInto("permission_profiles")
    .values({
      organization_id: ctx.org.id,
      slug: `${slug}-${ctx.tag}`,
      name,
      capabilities: JSON.stringify(capabilities),
      is_system: false,
      data_scope: "own",
    })
    .returning(["id", "slug", "name", "data_scope"])
    .executeTakeFirstOrThrow();
}

describe("/api/external/cmiam/catalog: R10 a R13", () => {
  let ctx: Ctx;
  const stranger = randomUUID();
  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c4-catalogo");
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("aceite 1: R10 emite o entry_version da função do SDK, e R04 e R05 aceitam esse mesmo valor", async () => {
    const custom = await makeProfile(ctx, "vendas", ["reports.view", "business.write"], "Vendas");
    const adminProfile = await makeProfile(ctx, "gov", ["ai.governance"], "Governança");
    const team = await createSyntheticTeam(ctx.org, `Equipe ${ctx.tag}`, ctx.admin.id);

    const target = await createSyntheticUser(ctx.org, `alvo-${ctx.tag}@teste.invalid`);
    const targetExternal = randomUUID();
    await link(ctx.org.id, target.id, targetExternal);
    const first = await readCatalog(ctx);
    expect(first.res.statusCode).toBe(200);
    expect(first.json.result.product).toBe("cmcrm");
    expect(first.json.result.catalog_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    const keys = (first.json.result.capabilities as Array<{ key: string; risk_class: string }>).map(
      (c) => [c.key, c.risk_class],
    );
    expect(keys).toContainEqual(["ai.governance", "administrative"]);
    expect(keys).toContainEqual(["reports.view", "normal"]);

    const entries = first.json.result.entries as CatalogEntry[];
    for (const e of entries) {
      // a versão que R10 emite é a função do SDK sobre a PRÓPRIA entrada emitida (contagens e versão saem do hash)
      expect({ kind: e.kind, v: computeEntryVersion(e) }).toEqual({
        kind: e.kind,
        v: e.entry_version,
      });
    }
    const profileEntry = entries.find((e) => e.catalog_id === custom.id)!;
    expect(profileEntry).toMatchObject({
      kind: "permission_profile",
      slug: custom.slug,
      is_system: false,
      deletable: true,
      edit_policy: "name_and_capabilities",
      data_scope: "own",
      capabilities: ["business.write", "reports.view"],
      assigned_count: 0,
      approval_ref_count: 0,
    });
    const teamEntry = entries.find((e) => e.catalog_id === team)!;
    expect(teamEntry).toMatchObject({
      kind: "team",
      is_active: true,
      manager_local_user_id: ctx.admin.id,
    });
    expect(Object.keys(teamEntry)).not.toContain("approval_ref_count");

    // R04 e R05 conferem expected_entry_version com o MESMO valor que R10 emitiu
    const r04 = await send(ctx, {
      method: "PUT",
      target: `/api/external/cmiam/users/${targetExternal}/assignment`,
      scope: "users.assign",
      keyClass: "write",
      body: {
        idempotency_key: nextKey("asg"),
        expected_entry_version: profileEntry.entry_version,
        assignment: { permission_profile_id: custom.id, team_id: null },
      },
    });
    expect(r04.json.result).toMatchObject({ outcome: "updated" });

    const adminEntry = entries.find((e) => e.catalog_id === adminProfile.id)!;
    const r05 = await send(ctx, {
      method: "PUT",
      target: `/api/external/cmiam/users/${targetExternal}/admin`,
      scope: "users.assign_admin",
      keyClass: "admin",
      body: {
        idempotency_key: nextKey("adm"),
        is_admin: true,
        permission_profile_id: adminProfile.id,
        expected_entry_version: adminEntry.entry_version,
      },
    });
    expect(r05.json.result).toMatchObject({ outcome: "updated", is_admin: true });

    // o catalog_hash muda quando uma entrada muda e é estável sem mudança
    const again = await readCatalog(ctx);
    expect(again.json.result.catalog_hash).toBe(first.json.result.catalog_hash);
    await migrator
      .updateTable("permission_profiles")
      .set({ name: "Vendas 2" })
      .where("id", "=", custom.id)
      .execute();
    const changed = await readCatalog(ctx);
    expect(changed.json.result.catalog_hash).not.toBe(first.json.result.catalog_hash);
  });

  it("R11: perfil novo nasce own com slug gerado; colisão (inclusive com perfil de sistema) é 409, nunca 500", async () => {
    const r = await create(ctx, "permission_profile", {
      name: "Consultor Exemplo",
      job_title: "Consultor",
      capabilities: ["reports.view"],
    });
    expect(r.res.statusCode).toBe(200);
    expect(r.json.result).toMatchObject({
      outcome: "created",
      kind: "permission_profile",
      slug: "consultor-exemplo",
    });
    const id = r.json.result.catalog_id as string;
    const row = await profileRow(id);
    expect(row).toMatchObject({ data_scope: "own", is_system: false, job_role: "Consultor" });
    // o entry_version devolvido é o que R10 emite agora
    expect((await entryOf(ctx, id)).entry_version).toBe(r.json.result.entry_version);
    expect(await audits(ctx.org.id, "cmiam.catalog.create")).not.toHaveLength(0);

    expectError(
      await create(ctx, "permission_profile", { name: "Consultor  Exemplo", capabilities: [] }),
      "CATALOG_SLUG_CONFLICT",
    );
    // o slug de um perfil de sistema também é ocupado
    await seedSystemProfile(ctx, "visualizador");
    expectError(
      await create(ctx, "permission_profile", { name: "Visualizador", capabilities: [] }),
      "CATALOG_SLUG_CONFLICT",
    );
    // dois pedidos simultâneos com o mesmo nome: um cria, o outro é conflito (a violação 23505 não vira 500)
    const [a, b] = await Promise.all([
      create(ctx, "permission_profile", { name: "Corrida Dupla", capabilities: [] }),
      create(ctx, "permission_profile", { name: "Corrida Dupla", capabilities: [] }),
    ]);
    const codes = [a, b].map((x) => x.res.statusCode).sort();
    expect(codes).toEqual([200, 409]);
    const loser = a.res.statusCode === 409 ? a : b;
    expect(loser.json.error.code).toBe("CATALOG_SLUG_CONFLICT");
    expect(JSON.stringify(loser.json)).not.toMatch(/Corrida Dupla/);
  });

  it("R11: esquema, data_scope, capacidade desconhecida e capacidade administrativa", async () => {
    expectError(
      await create(ctx, "permission_profile", {
        name: "Com Escopo",
        capabilities: [],
        data_scope: "legacy",
      }),
      "DATA_SCOPE_NOT_ALLOWED",
    );
    expectError(
      await create(ctx, "permission_profile", { name: "Com Slug", capabilities: [], slug: "x" }),
      "VALIDATION_FAILED",
    );
    expectError(
      await create(ctx, "permission_profile", {
        name: "De Sistema",
        capabilities: [],
        is_system: true,
      }),
      "VALIDATION_FAILED",
    );
    expectError(
      await create(ctx, "permission_profile", { name: "!!", capabilities: [] }),
      "VALIDATION_FAILED",
    );
    expectError(
      await create(ctx, "permission_profile", { name: "Cap Falsa", capabilities: ["nao.existe"] }),
      "CAPABILITY_UNKNOWN",
    );
    expectError(await create(ctx, "role", { name: "Papel" }), "CATALOG_KIND_NOT_SUPPORTED");
    expect(
      await migrator
        .selectFrom("permission_profiles")
        .select("id")
        .where("name", "in", ["Com Escopo", "Com Slug", "De Sistema", "Cap Falsa"])
        .execute(),
    ).toHaveLength(0);

    // capacidade administrativa: só com autor administrador, e alerta os administradores
    expectError(
      await create(
        ctx,
        "permission_profile",
        { name: "Governança Nova", capabilities: ["ai.governance"] },
        stranger,
      ),
      "ACTOR_NOT_PRODUCT_ADMIN",
    );
    const ok = await create(ctx, "permission_profile", {
      name: "Governança Nova",
      capabilities: ["ai.governance"],
    });
    expect(ok.json.error?.code).toBeUndefined();
    expect(ok.res.statusCode).toBe(200);
    expect(await alertsFor(ctx.org.id, ok.json.result.catalog_id)).not.toHaveLength(0);
  });

  it("aceite 2: usuário real com perfil criado por R11 vê só os próprios registros", async () => {
    const created = await create(ctx, "permission_profile", {
      name: "Visão Própria",
      capabilities: ["business.write"],
    });
    const profileId = created.json.result.catalog_id as string;
    const viewer = await createSyntheticUser(ctx.org, `viewer-${ctx.tag}@teste.invalid`);
    const viewerExternal = randomUUID();
    await link(ctx.org.id, viewer.id, viewerExternal);
    const assigned = await send(ctx, {
      method: "PUT",
      target: `/api/external/cmiam/users/${viewerExternal}/assignment`,
      scope: "users.assign",
      keyClass: "write",
      body: {
        idempotency_key: nextKey("asg"),
        expected_entry_version: created.json.result.entry_version,
        assignment: { permission_profile_id: profileId, team_id: null },
      },
    });
    expect(assigned.json.result.outcome).toBe("updated");

    const companyId = await createSyntheticCompany(ctx.org, `Empresa ${ctx.tag}`);
    const mine = await createSyntheticTask(ctx.org, {
      title: "Minha tarefa",
      companyId,
      assigneeUserId: viewer.id,
      createdByUserId: viewer.id,
    });
    const theirs = await createSyntheticTask(ctx.org, {
      title: "Tarefa do admin",
      companyId,
      assigneeUserId: ctx.admin.id,
      createdByUserId: ctx.admin.id,
    });
    const seen = (await tasks.list(tenantOf(ctx.org, viewer), viewer.email, {})).map((t) => t.id);
    expect(seen).toContain(mine);
    expect(seen).not.toContain(theirs);
    // e quem é administrador continua vendo tudo
    const adminSeen = (await tasks.list(tenantOf(ctx.org, ctx.admin), ctx.admin.email, {})).map(
      (t) => t.id,
    );
    expect(adminSeen).toEqual(expect.arrayContaining([mine, theirs]));
  });

  it("R11 de equipe: gestor de outra organização é recusado; gestor válido cria", async () => {
    const other = await createSyntheticOrg("c4-outra");
    try {
      const foreign = await createSyntheticUser(other, `gestor-${ctx.tag}@teste.invalid`);
      expectError(
        await create(ctx, "team", { name: "Equipe X", manager_local_user_id: foreign.id }),
        "VALIDATION_FAILED",
      );
      const ok = await create(ctx, "team", {
        name: "Equipe Y",
        description: "d",
        manager_local_user_id: ctx.admin.id,
      });
      expect(ok.res.statusCode).toBe(200);
      expect(ok.json.result).toMatchObject({ outcome: "created", kind: "team" });
      expect((await entryOf(ctx, ok.json.result.catalog_id)).entry_version).toBe(
        ok.json.result.entry_version,
      );
    } finally {
      await deleteSyntheticOrg(other.id);
    }
  });

  it("aceite 2: R12 de perfil de sistema muda nome e capacidades com registro, e mantém slug e data_scope", async () => {
    await seedSystemProfile(ctx, "pre-vendas");
    const system = await migrator
      .selectFrom("permission_profiles")
      .selectAll()
      .where("organization_id", "=", ctx.org.id)
      .where("slug", "=", "pre-vendas")
      .executeTakeFirstOrThrow();
    expect(system.is_system).toBe(true);
    const before = await entryOf(ctx, system.id);

    // sem administrador do CMCRM: ACTOR_NOT_PRODUCT_ADMIN e nada muda
    expectError(
      await edit(
        ctx,
        "permission_profile",
        system.id,
        before.entry_version,
        { name: "Invasão" },
        stranger,
      ),
      "ACTOR_NOT_PRODUCT_ADMIN",
    );
    expect((await profileRow(system.id))?.name).toBe(system.name);

    // versão velha: CATALOG_VERSION_MISMATCH
    expectError(
      await edit(ctx, "permission_profile", system.id, `sha256:${"0".repeat(64)}`, { name: "Xx" }),
      "CATALOG_VERSION_MISMATCH",
    );
    // slug, data_scope e job_title nunca mudam por esta rota
    for (const changes of [{ slug: "outro" }, { data_scope: "own" }, { job_title: "Chefe" }]) {
      expectError(
        await edit(ctx, "permission_profile", system.id, before.entry_version, changes),
        "CATALOG_ENTRY_PROTECTED",
      );
    }
    expectError(
      await edit(ctx, "permission_profile", system.id, before.entry_version, { is_system: false }),
      "VALIDATION_FAILED",
    );
    expect(await profileRow(system.id)).toMatchObject({ name: system.name, slug: "pre-vendas" });

    // o administrador do CMCRM edita nome e capacidades; este é o ÚNICO administrador da organização,
    // e R12 nunca dispara a trava de último administrador
    const ok = await edit(ctx, "permission_profile", system.id, before.entry_version, {
      name: "Pré-vendas Renomeado",
      capabilities: ["reports.view"],
    });
    expect(ok.res.statusCode).toBe(200);
    expect(ok.json.result.outcome).toBe("updated");
    const after = await profileRow(system.id);
    expect(after).toMatchObject({
      name: "Pré-vendas Renomeado",
      capabilities: ["reports.view"],
      slug: "pre-vendas",
      data_scope: "legacy",
      is_system: true,
    });
    expect(ok.json.result.entry_version).toBe((await entryOf(ctx, system.id)).entry_version);
    const rows = await audits(ctx.org.id, "cmiam.catalog.update");
    const mine = rows.filter((r) => r.entity_id === system.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.actor_service).toBe("cmiam");
    const changes = mine[0]?.changes as Record<string, unknown>;
    expect(changes["actor_human"]).toEqual({ external_id: ctx.adminExternal });
    expect(changes).toMatchObject({ is_system: true, slug: "pre-vendas", data_scope: "legacy" });

    // repetir a mesma edição com a versão nova não muda nada
    const same = await edit(ctx, "permission_profile", system.id, ok.json.result.entry_version, {
      name: "Pré-vendas Renomeado",
    });
    expect(same.json.result.outcome).toBe("unchanged");
    expect(
      (await audits(ctx.org.id, "cmiam.catalog.update")).filter((r) => r.entity_id === system.id),
    ).toHaveLength(1);
  });

  it("R12 de perfil personalizado: acrescentar capacidade administrativa exige administrador e alerta", async () => {
    const custom = await makeProfile(ctx, "editavel", ["reports.view"], "Editável");
    const v0 = (await entryOf(ctx, custom.id)).entry_version;
    expectError(
      await edit(
        ctx,
        "permission_profile",
        custom.id,
        v0,
        { capabilities: ["reports.view", "ai.governance"] },
        stranger,
      ),
      "ACTOR_NOT_PRODUCT_ADMIN",
    );
    // renomear sem acrescentar capacidade administrativa não exige administrador
    const rename = await edit(
      ctx,
      "permission_profile",
      custom.id,
      v0,
      { name: "Editável 2" },
      stranger,
    );
    expect(rename.json.result.outcome).toBe("updated");
    const v1 = rename.json.result.entry_version as string;
    expectError(
      await edit(ctx, "permission_profile", custom.id, v1, { capabilities: ["nao.existe"] }),
      "CAPABILITY_UNKNOWN",
    );
    const grant = await edit(ctx, "permission_profile", custom.id, v1, {
      capabilities: ["reports.view", "ai.governance"],
    });
    expect(grant.json.result.outcome).toBe("updated");
    expect(await alertsFor(ctx.org.id, custom.id)).not.toHaveLength(0);
    expectError(
      await edit(ctx, "permission_profile", randomUUID(), v1, { name: "Nada" }),
      "CATALOG_ENTRY_NOT_FOUND",
    );
  });

  it("SEC-2 achado 4: R12 retirar capacidade administrativa também exige administrador", async () => {
    const custom = await makeProfile(
      ctx,
      "sec2-retira",
      ["reports.view", "ai.governance"],
      "Retira Admin",
    );
    const v0 = (await entryOf(ctx, custom.id)).entry_version;
    expectError(
      await edit(
        ctx,
        "permission_profile",
        custom.id,
        v0,
        { capabilities: ["reports.view"] },
        stranger,
      ),
      "ACTOR_NOT_PRODUCT_ADMIN",
    );
    const ok = await edit(ctx, "permission_profile", custom.id, v0, {
      capabilities: ["reports.view"],
    });
    expect(ok.json.result.outcome).toBe("updated");
  });

  it("R12 de equipe: troca gestor e estado; gestor inválido é recusado", async () => {
    const team = await createSyntheticTeam(ctx.org, `Equipe Edit ${ctx.tag}`);
    const v0 = (await entryOf(ctx, team)).entry_version;
    expectError(
      await edit(ctx, "team", team, v0, { manager_local_user_id: randomUUID() }),
      "VALIDATION_FAILED",
    );
    const ok = await edit(ctx, "team", team, v0, {
      name: "Equipe Editada",
      manager_local_user_id: ctx.admin.id,
      is_active: false,
    });
    expect(ok.json.result.outcome).toBe("updated");
    expect(
      await migrator
        .selectFrom("teams")
        .selectAll()
        .where("id", "=", team)
        .executeTakeFirstOrThrow(),
    ).toMatchObject({
      name: "Equipe Editada",
      is_active: false,
      manager_user_id: ctx.admin.id,
    });
    expect(ok.json.result.entry_version).toBe((await entryOf(ctx, team)).entry_version);
  });

  it("aceite 2: R13 e deleteTeam não apagam sales_targets em cascata", async () => {
    const withTargets = await createSyntheticTeam(ctx.org, `Equipe Metas ${ctx.tag}`);
    await migrator
      .insertInto("sales_targets")
      .values({
        organization_id: ctx.org.id,
        team_id: withTargets,
        period_start: "2026-01-01",
        period_end: "2026-03-31",
        target_value: "1000.00",
      })
      .execute();
    const targets = () =>
      migrator
        .selectFrom("sales_targets")
        .select("id")
        .where("team_id", "=", withTargets)
        .execute();
    expect(await targets()).toHaveLength(1);

    // caminho de máquina: CATALOG_ENTRY_IN_USE e a meta continua lá
    const e = await entryOf(ctx, withTargets);
    const refused = await remove(ctx, "team", withTargets, e.entry_version);
    expectError(refused, "CATALOG_ENTRY_IN_USE");
    expect(refused.json.error.details).toMatchObject({ reason: "sales_targets" });
    expect(await targets()).toHaveLength(1);
    expect(
      await migrator.selectFrom("teams").select("id").where("id", "=", withTargets).execute(),
    ).toHaveLength(1);

    // caminho humano: 409 com a contagem, e a meta continua lá
    await expect(users.deleteTeam(tenantOf(ctx.org, ctx.admin), withTargets)).rejects.toMatchObject(
      {
        status: 409,
      },
    );
    expect(await targets()).toHaveLength(1);

    // equipe com pessoa vinculada também é recusada; equipe vazia e sem meta é excluída
    const withMember = await createSyntheticTeam(ctx.org, `Equipe Gente ${ctx.tag}`);
    await migrator
      .updateTable("users")
      .set({ team_id: withMember })
      .where("id", "=", ctx.admin.id)
      .execute();
    expectError(
      await remove(ctx, "team", withMember, (await entryOf(ctx, withMember)).entry_version),
      "CATALOG_ENTRY_IN_USE",
    );
    await migrator
      .updateTable("users")
      .set({ team_id: null })
      .where("id", "=", ctx.admin.id)
      .execute();
    const free = await createSyntheticTeam(ctx.org, `Equipe Livre ${ctx.tag}`);
    expectError(
      await remove(ctx, "team", free, `sha256:${"2".repeat(64)}`),
      "CATALOG_VERSION_MISMATCH",
    );
    const gone = await remove(ctx, "team", free, (await entryOf(ctx, free)).entry_version);
    expect(gone.json.result).toMatchObject({ outcome: "updated", kind: "team", deleted: true });
    expect(
      await migrator.selectFrom("teams").select("id").where("id", "=", free).execute(),
    ).toHaveLength(0);
  });

  it("R13 de perfil: sistema é protegido, em uso é recusado, livre é excluído", async () => {
    const system = await migrator
      .selectFrom("permission_profiles")
      .select("id")
      .where("organization_id", "=", ctx.org.id)
      .where("slug", "=", "visualizador")
      .executeTakeFirstOrThrow();
    expectError(
      await remove(
        ctx,
        "permission_profile",
        system.id,
        (await entryOf(ctx, system.id)).entry_version,
      ),
      "CATALOG_ENTRY_PROTECTED",
    );
    const used = await makeProfile(ctx, "em-uso", ["reports.view"]);
    await migrator
      .updateTable("users")
      .set({ permission_profile_id: used.id })
      .where("id", "=", ctx.admin.id)
      .execute();
    expectError(
      await remove(ctx, "permission_profile", used.id, (await entryOf(ctx, used.id)).entry_version),
      "CATALOG_ENTRY_IN_USE",
    );
    await migrator
      .updateTable("users")
      .set({ permission_profile_id: null })
      .where("id", "=", ctx.admin.id)
      .execute();
    const free = await makeProfile(ctx, "livre", ["reports.view"]);
    const gone = await remove(
      ctx,
      "permission_profile",
      free.id,
      (await entryOf(ctx, free.id)).entry_version,
    );
    expect(gone.json.result).toMatchObject({ outcome: "updated", deleted: true });
    expect(await profileRow(free.id)).toBeUndefined();
  });

  it("caminho humano: createTeam valida o gestor e a criação de perfil com nome repetido é 409 sem repetir o nome", async () => {
    const other = await createSyntheticOrg("c4-humano");
    try {
      const foreign = await createSyntheticUser(other, `g-${ctx.tag}@teste.invalid`);
      await expect(
        users.createTeam(tenantOf(ctx.org, ctx.admin), {
          name: "Humana",
          managerUserId: foreign.id,
        }),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      await deleteSyntheticOrg(other.id);
    }
    const dto = { name: "Nome Humano Repetido", capabilities: [] as string[] };
    await profiles.create(tenantOf(ctx.org, ctx.admin), dto);
    const err = await profiles.create(tenantOf(ctx.org, ctx.admin), dto).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 409 });
    expect(String((err as Error).message)).not.toContain("Nome Humano Repetido");
  });
});
