import { createHash, randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ERROR_CATALOG, sha256b64u, signJws, testing, type ErrorCode } from "@cmiam/product-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import { CmiamMachineRoutesService } from "../../src/modules/cmiam-integration/cmiam-machine-routes.service.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F4 do CMIaM, C3 — R04 (perfil e equipe) e R05 (permissão administrativa) pelo HTTP real da porta de
 * máquina, mais a ordem única de trava (tenant antes da linha) entre `setUserRole` e R06, e o e-mail
 * mestre recusando `convite-pendente`. Vetores: CMIaM `docs/03-api-de-maquina.md` (R04, R05, §6, §12
 * itens 8 e 25).
 */

const migrator = getMigratorDb();
const BASE = "/api/external/cmiam";
let app: NestFastifyApplication;
let routes: CmiamMachineRoutesService;
let users: UsersTeamsService;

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
  routes = moduleRef.get(CmiamMachineRoutesService);
  users = moduleRef.get(UsersTeamsService);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

interface Ctx {
  org: SyntheticOrg;
  write: ReturnType<typeof testing.generateEd25519>;
  adminKey: ReturnType<typeof testing.generateEd25519>;
  admin: SyntheticUser;
  adminExternal: string;
  tag: string;
}

async function link(organizationId: string, userId: string, external: string) {
  const linkId = randomUUID();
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
  const tag = org.id.slice(0, 6);
  const admin = await createSyntheticUser(org, `admin-${tag}@teste.invalid`, "org_admin");
  const adminExternal = randomUUID();
  await link(org.id, admin.id, adminExternal);
  return { org, write: keys.write, adminKey: keys.admin, admin, adminExternal, tag };
}

interface Call {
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
    htm: "PUT",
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
    method: "PUT",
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

let keySeq = 0;
const nextKey = (p: string) => `${p}-chave-de-teste-${String(++keySeq).padStart(8, "0")}`;

const userRow = (id: string) =>
  migrator.selectFrom("users").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
const audits = (orgId: string, action: string) =>
  migrator
    .selectFrom("audit_log")
    .selectAll()
    .where("organization_id", "=", orgId)
    .where("action", "=", action)
    .execute();

async function linkedUser(ctx: Ctx, label: string, role: "org_admin" | "member" = "member") {
  const user = await createSyntheticUser(ctx.org, `${label}-${ctx.tag}@teste.invalid`, role);
  const external = randomUUID();
  await link(ctx.org.id, user.id, external);
  return { user, external };
}

async function makeProfile(ctx: Ctx, slug: string, capabilities: string[], name = slug) {
  const row = await migrator
    .insertInto("permission_profiles")
    .values({
      organization_id: ctx.org.id,
      slug: `${slug}-${ctx.tag}`,
      name,
      capabilities: JSON.stringify(capabilities),
      is_system: false,
      data_scope: "own",
    })
    .returning(["id", "slug", "name", "job_role", "is_system", "data_scope", "capabilities"])
    .executeTakeFirstOrThrow();
  return row;
}

/** A versão calculada À MÃO (chaves já em ordem, `capabilities` ordenadas): não usa o código sob teste. */
function profileVersion(p: {
  id: string;
  slug: string;
  name: string;
  job_role: string | null;
  is_system: boolean;
  data_scope: string;
  capabilities: string[];
}) {
  const caps = [...p.capabilities].sort();
  const canonical =
    `{"capabilities":${JSON.stringify(caps)},"catalog_id":${JSON.stringify(p.id)},` +
    `"data_scope":${JSON.stringify(p.data_scope)},"deletable":${!p.is_system},` +
    `"edit_policy":"name_and_capabilities","is_system":${p.is_system},` +
    `"job_title":${JSON.stringify(p.job_role)},"kind":"permission_profile",` +
    `"name":${JSON.stringify(p.name)},"slug":${JSON.stringify(p.slug)}}`;
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

const assign = (
  ctx: Ctx,
  external: string,
  body: Record<string, unknown>,
  extra: Partial<Call> = {},
) =>
  send(ctx, {
    target: `${BASE}/users/${external}/assignment`,
    scope: "users.assign",
    body: { idempotency_key: nextKey("asg"), ...body },
    ...extra,
  });

const setAdmin = (
  ctx: Ctx,
  external: string,
  body: Record<string, unknown>,
  extra: Partial<Call> = {},
) =>
  send(ctx, {
    target: `${BASE}/users/${external}/admin`,
    scope: "users.assign_admin",
    keyClass: "admin",
    body: { idempotency_key: nextKey("adm"), ...body },
    ...extra,
  });

describe("/api/external/cmiam: R04 perfil e equipe", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c3-r04");
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("aceite 1: versão errada dá CATALOG_VERSION_MISMATCH sem efeito; versão certa atribui e audita", async () => {
    const t = await linkedUser(ctx, "r04a");
    const before = await userRow(t.user.id);
    const profile = await makeProfile(ctx, "vendas", ["leads.read", "companies.read"]);

    const stale = await assign(ctx, t.external, {
      expected_entry_version: `sha256:${"0".repeat(64)}`,
      assignment: { permission_profile_id: profile.id, team_id: null },
    });
    expectError(stale, "CATALOG_VERSION_MISMATCH");
    const after = await userRow(t.user.id);
    expect(after.permission_profile_id).toBe(before.permission_profile_id);
    expect(await audits(ctx.org.id, "cmiam.user.assign")).toHaveLength(0);

    const ok = await assign(ctx, t.external, {
      expected_entry_version: profileVersion({ ...profile, capabilities: profile.capabilities }),
      assignment: { permission_profile_id: profile.id, team_id: null },
    });
    expect(ok.res.statusCode).toBe(200);
    expect(ok.json.result).toMatchObject({
      outcome: "updated",
      external_id: t.external,
      local_user_id: t.user.id,
      assignment: { permission_profile_id: profile.id, team_id: null },
    });
    expect((await userRow(t.user.id)).permission_profile_id).toBe(profile.id);
    const rows = await audits(ctx.org.id, "cmiam.user.assign");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0]?.changes)).not.toMatch(/@/);

    // o conteúdo da entrada mudou depois da leitura: a versão antiga não vale mais
    await migrator
      .updateTable("permission_profiles")
      .set({ name: "Vendas renomeado" })
      .where("id", "=", profile.id)
      .execute();
    const other = await linkedUser(ctx, "r04b");
    expectError(
      await assign(ctx, other.external, {
        expected_entry_version: profileVersion(profile),
        assignment: { permission_profile_id: profile.id, team_id: null },
      }),
      "CATALOG_VERSION_MISMATCH",
    );
  });

  it("perfil sem expected_entry_version é VALIDATION_FAILED; perfil de outra organização é ASSIGNMENT_INVALID", async () => {
    const t = await linkedUser(ctx, "r04c");
    const profile = await makeProfile(ctx, "semversao", ["leads.read"]);
    expectError(
      await assign(ctx, t.external, {
        assignment: { permission_profile_id: profile.id, team_id: null },
      }),
      "VALIDATION_FAILED",
    );
    expectError(
      await assign(ctx, t.external, {
        expected_entry_version: `sha256:${"1".repeat(64)}`,
        assignment: { permission_profile_id: randomUUID(), team_id: null },
      }),
      "ASSIGNMENT_INVALID",
    );
  });

  it("recusa equipe inativa; equipe que a conta já tem continua aceita; equipe ativa com versão da equipe", async () => {
    const t = await linkedUser(ctx, "r04d");
    const manager = await linkedUser(ctx, "r04g");
    const teamId = await createSyntheticTeam(ctx.org, `Equipe ${ctx.tag}`, manager.user.id);
    const inactiveId = await createSyntheticTeam(ctx.org, `Inativa ${ctx.tag}`);
    await migrator
      .updateTable("teams")
      .set({ is_active: false })
      .where("id", "=", inactiveId)
      .execute();

    expectError(
      await assign(ctx, t.external, {
        assignment: { permission_profile_id: null, team_id: inactiveId },
      }),
      "ASSIGNMENT_INVALID",
    );
    expect((await userRow(t.user.id)).team_id).toBeNull();

    // versão da equipe (inclui o gestor), calculada à mão
    const teamVersion = `sha256:${createHash("sha256")
      .update(
        `{"catalog_id":"${teamId}","is_active":true,"kind":"team","manager_local_user_id":"${manager.user.id}","name":"Equipe ${ctx.tag}"}`,
      )
      .digest("hex")}`;
    expectError(
      await assign(ctx, t.external, {
        expected_entry_version: `sha256:${"2".repeat(64)}`,
        assignment: { permission_profile_id: null, team_id: teamId },
      }),
      "CATALOG_VERSION_MISMATCH",
    );
    const ok = await assign(ctx, t.external, {
      expected_entry_version: teamVersion,
      assignment: { permission_profile_id: null, team_id: teamId },
    });
    expect(ok.json.result).toMatchObject({ outcome: "updated" });
    expect((await userRow(t.user.id)).team_id).toBe(teamId);

    // a equipe é desativada depois: reenviar o estado atual não é atribuir
    await migrator
      .updateTable("teams")
      .set({ is_active: false })
      .where("id", "=", teamId)
      .execute();
    const same = await assign(ctx, t.external, {
      assignment: { permission_profile_id: null, team_id: teamId },
    });
    expect(same.json.result).toMatchObject({ outcome: "unchanged" });
  });

  it("perfil sensível, para conceder ou retirar, é ADMIN_SCOPE_REQUIRED sem chamador administrador; com ele a conta segue member (só R05 dá org_admin)", async () => {
    const t = await linkedUser(ctx, "r04e");
    const semAdmin = { trigger: "directory_sync", human: null };
    const adminProfile = await makeProfile(ctx, "gestor", ["ai.governance", "leads.read"]);
    const plain = await makeProfile(ctx, "comum", ["leads.read"]);
    expectError(
      await assign(
        ctx,
        t.external,
        {
          expected_entry_version: profileVersion(adminProfile),
          assignment: { permission_profile_id: adminProfile.id, team_id: null },
        },
        semAdmin,
      ),
      "ADMIN_SCOPE_REQUIRED",
    );
    expect((await userRow(t.user.id)).permission_profile_id).not.toBe(adminProfile.id);

    // quem já tem o perfil administrativo não o perde por R04
    await migrator
      .updateTable("users")
      .set({ permission_profile_id: adminProfile.id })
      .where("id", "=", t.user.id)
      .execute();
    expectError(
      await assign(
        ctx,
        t.external,
        {
          expected_entry_version: profileVersion(plain),
          assignment: { permission_profile_id: plain.id, team_id: null },
        },
        semAdmin,
      ),
      "ADMIN_SCOPE_REQUIRED",
    );
    expectError(
      await assign(
        ctx,
        t.external,
        { assignment: { permission_profile_id: null, team_id: null } },
        semAdmin,
      ),
      "ADMIN_SCOPE_REQUIRED",
    );
    // um member como `actor_human` também não vale: o chamador tem de ser org_admin ativo
    const comum = await linkedUser(ctx, "r04m");
    expectError(
      await assign(
        ctx,
        t.external,
        {
          expected_entry_version: profileVersion(plain),
          assignment: { permission_profile_id: plain.id, team_id: null },
        },
        { human: comum.external },
      ),
      "ADMIN_SCOPE_REQUIRED",
    );
    // chamador administrador: aceito, e o papel continua member
    const viaAdmin = await assign(ctx, t.external, {
      expected_entry_version: profileVersion(plain),
      assignment: { permission_profile_id: plain.id, team_id: null },
    });
    expect(viaAdmin.res.statusCode).toBe(200);
    expect(await userRow(t.user.id)).toMatchObject({
      role: "member",
      permission_profile_id: plain.id,
    });
    const g = await assign(ctx, t.external, {
      expected_entry_version: profileVersion(adminProfile),
      assignment: { permission_profile_id: adminProfile.id, team_id: null },
    });
    expect(g.res.statusCode).toBe(200);
    expect(await userRow(t.user.id)).toMatchObject({
      role: "member",
      permission_profile_id: adminProfile.id,
    });

    const s = await linkedUser(ctx, "r04f");
    const viaSync = await assign(
      ctx,
      s.external,
      {
        expected_entry_version: profileVersion(plain),
        assignment: { permission_profile_id: plain.id, team_id: null },
      },
      { trigger: "directory_sync", human: null },
    );
    expect(viaSync.res.statusCode).toBe(200);
    expect((await userRow(s.user.id)).permission_profile_id).toBe(plain.id);
  });

  it("CRM-SCOPE (e): o actor_human do perfil sensível é conferido no banco do CMCRM: member, de outra org, org_admin inativo ou sem actor_human recusam", async () => {
    const t = await linkedUser(ctx, "r04x");
    const sens = await makeProfile(ctx, "gestor-x", ["ai.governance", "leads.read"]);
    const body = {
      expected_entry_version: profileVersion(sens),
      assignment: { permission_profile_id: sens.id, team_id: null },
    };
    const recusado = async (human: string | null, trigger = "admin_action") => {
      expectError(await assign(ctx, t.external, body, { human, trigger }), "ADMIN_SCOPE_REQUIRED");
      expect((await userRow(t.user.id)).permission_profile_id).not.toBe(sens.id);
    };
    // member da mesma org
    await recusado((await linkedUser(ctx, "r04xm")).external);
    // org_admin ATIVO, mas de OUTRA organização (o vínculo não existe nesta)
    const outra = await setupOrg("crm-scope-e");
    try {
      await recusado(outra.adminExternal);
    } finally {
      await deleteSyntheticOrg(outra.org.id);
    }
    // org_admin desta org, porém inativo
    const inativo = await linkedUser(ctx, "r04xi", "org_admin");
    await migrator
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", inativo.user.id)
      .execute();
    await recusado(inativo.external);
    // external_id que não é de ninguém
    await recusado(randomUUID());
    // sem actor_human (directory_sync)
    await recusado(null, "directory_sync");
    // controle: o org_admin ativo desta org passa e a conta segue member
    const ok = await assign(ctx, t.external, body);
    expect(ok.res.statusCode).toBe(200);
    expect(await userRow(t.user.id)).toMatchObject({
      role: "member",
      permission_profile_id: sens.id,
    });
  });

  it("vínculo inexistente e conta removida", async () => {
    expectError(
      await assign(ctx, randomUUID(), {
        assignment: { permission_profile_id: null, team_id: null },
      }),
      "ACCOUNT_LINK_NOT_FOUND",
    );
    const t = await linkedUser(ctx, "r04h");
    await migrator
      .updateTable("users")
      .set({ status: "removido" })
      .where("id", "=", t.user.id)
      .execute();
    expectError(
      await assign(ctx, t.external, { assignment: { permission_profile_id: null, team_id: null } }),
      "USER_TERMINAL",
    );
  });
});

describe("/api/external/cmiam: R05 permissão administrativa", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c3-r05");
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("aceite 1: R05 sobre si mesmo é SELF_ACTION_FORBIDDEN e não muda nada (compara o external_id do vínculo)", async () => {
    await linkedUser(ctx, "outro", "org_admin");
    const r = await setAdmin(ctx, ctx.adminExternal, { is_admin: false });
    expectError(r, "SELF_ACTION_FORBIDDEN");
    expect((await userRow(ctx.admin.id)).role).toBe("org_admin");
    expect(await audits(ctx.org.id, "cmiam.refused.self_action_forbidden")).toHaveLength(1);
  });

  it("autor que não é administrador do produto é ACTOR_NOT_PRODUCT_ADMIN (antes de qualquer outra recusa)", async () => {
    const t = await linkedUser(ctx, "r05a");
    const m = await linkedUser(ctx, "r05b");
    expectError(
      await setAdmin(ctx, t.external, { is_admin: true }, { human: m.external }),
      "ACTOR_NOT_PRODUCT_ADMIN",
    );
    expectError(
      await setAdmin(ctx, t.external, { is_admin: true }, { human: randomUUID() }),
      "ACTOR_NOT_PRODUCT_ADMIN",
    );
    expect((await userRow(t.user.id)).role).toBe("member");
  });

  it("concede e retira administração; alerta os administradores a cada mudança; repetir não muda nada", async () => {
    const t = await linkedUser(ctx, "r05c");
    const key = nextKey("adm");
    const up = await setAdmin(ctx, t.external, { idempotency_key: key, is_admin: true });
    expect(up.res.statusCode).toBe(200);
    expect(up.json.result).toMatchObject({
      outcome: "updated",
      external_id: t.external,
      local_user_id: t.user.id,
      is_admin: true,
    });
    expect((await userRow(t.user.id)).role).toBe("org_admin");
    const alerts = await migrator
      .selectFrom("notifications")
      .selectAll()
      .where("organization_id", "=", ctx.org.id)
      .where("title", "like", "Permissão administrativa concedida%")
      .execute();
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.some((n) => `${n.title} ${n.body}`.includes("@"))).toBe(false);

    expect((await setAdmin(ctx, t.external, { is_admin: true })).json.result).toMatchObject({
      outcome: "unchanged",
    });

    const down = await setAdmin(ctx, t.external, { is_admin: false });
    expect(down.json.result).toMatchObject({ outcome: "updated", is_admin: false });
    expect((await userRow(t.user.id)).role).toBe("member");
    expect(await audits(ctx.org.id, "cmiam.user.admin")).toHaveLength(2);
  });

  it("is_admin=false sem perfil informa profile_assigned=false; com perfil exige a versão e a confere", async () => {
    const t = await linkedUser(ctx, "r05d", "org_admin");
    await migrator
      .updateTable("users")
      .set({ permission_profile_id: null })
      .where("id", "=", t.user.id)
      .execute();
    const profile = await makeProfile(ctx, "pos-admin", ["leads.read"]);

    expectError(
      await setAdmin(ctx, t.external, { is_admin: false, permission_profile_id: profile.id }),
      "VALIDATION_FAILED",
    );
    expectError(
      await setAdmin(ctx, t.external, {
        is_admin: false,
        permission_profile_id: profile.id,
        expected_entry_version: `sha256:${"3".repeat(64)}`,
      }),
      "CATALOG_VERSION_MISMATCH",
    );
    expect((await userRow(t.user.id)).role).toBe("org_admin");

    const ok = await setAdmin(ctx, t.external, {
      is_admin: false,
      permission_profile_id: profile.id,
      expected_entry_version: profileVersion(profile),
    });
    expect(ok.json.result).toMatchObject({
      outcome: "updated",
      is_admin: false,
      profile_assigned: true,
    });
    expect(await userRow(t.user.id)).toMatchObject({
      role: "member",
      permission_profile_id: profile.id,
    });

    const bare = await linkedUser(ctx, "r05e", "org_admin");
    const r = await setAdmin(ctx, bare.external, { is_admin: false });
    expect(r.json.result).toMatchObject({ is_admin: false, profile_assigned: false });
  });

  it("perfil administrativo vai por R05 (is_admin=true) e não com is_admin=false", async () => {
    const t = await linkedUser(ctx, "r05f");
    const adminProfile = await makeProfile(ctx, "diretor", ["approvals.decide.exception"]);
    expectError(
      await setAdmin(ctx, t.external, {
        is_admin: false,
        permission_profile_id: adminProfile.id,
        expected_entry_version: profileVersion(adminProfile),
      }),
      "ASSIGNMENT_INVALID",
    );
    const ok = await setAdmin(ctx, t.external, {
      is_admin: true,
      permission_profile_id: adminProfile.id,
      expected_entry_version: profileVersion(adminProfile),
    });
    expect(ok.json.result).toMatchObject({
      outcome: "updated",
      is_admin: true,
      profile_assigned: true,
    });
    expect(await userRow(t.user.id)).toMatchObject({
      role: "org_admin",
      permission_profile_id: adminProfile.id,
    });
  });

  it("SEC-2 achado 2: rebaixar sem perfil novo não deixa o perfil administrativo (ASSIGNMENT_INVALID); com perfil comum rebaixa", async () => {
    const t = await linkedUser(ctx, "r05s2", "org_admin");
    const adminProfile = await makeProfile(ctx, "sec2-dir", ["ai.governance"]);
    await migrator
      .updateTable("users")
      .set({ permission_profile_id: adminProfile.id })
      .where("id", "=", t.user.id)
      .execute();
    expectError(await setAdmin(ctx, t.external, { is_admin: false }), "ASSIGNMENT_INVALID");
    expect(await userRow(t.user.id)).toMatchObject({
      role: "org_admin",
      permission_profile_id: adminProfile.id,
    });
    const comum = await makeProfile(ctx, "sec2-comum", ["reports.view"]);
    const ok = await setAdmin(ctx, t.external, {
      is_admin: false,
      permission_profile_id: comum.id,
      expected_entry_version: profileVersion(comum),
    });
    expect(ok.json.result.outcome).toBe("updated");
    expect(await userRow(t.user.id)).toMatchObject({
      role: "member",
      permission_profile_id: comum.id,
    });
  });

  it("e-mail mestre não é rebaixado (MASTER_EMAIL_PROTECTED)", async () => {
    const m = await linkedUser(ctx, "r05m", "org_admin");
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", m.user.id)
      .execute();
    expectError(await setAdmin(ctx, m.external, { is_admin: false }), "MASTER_EMAIL_PROTECTED");
    expect((await userRow(m.user.id)).role).toBe("org_admin");
  });

  it("aceite 1: removendo o último administrador, LAST_ADMIN_PROTECTED sem efeito (a trava é defesa: o autor já seria outro administrador)", async () => {
    const solo = await setupOrg("c3-last");
    try {
      const spy = vi
        .spyOn(
          routes as unknown as { findProductAdmin: () => Promise<string | undefined> },
          "findProductAdmin",
        )
        .mockResolvedValue(solo.admin.id);
      // O autor "passa" na conferência de administrador, mas o alvo é o ÚNICO administrador que conta.
      const r = await setAdmin(
        solo,
        solo.adminExternal,
        { is_admin: false },
        { human: randomUUID() },
      );
      spy.mockRestore();
      expectError(r, "LAST_ADMIN_PROTECTED");
      expect((await userRow(solo.admin.id)).role).toBe("org_admin");
      expect(await audits(solo.org.id, "cmiam.user.admin")).toHaveLength(0);
    } finally {
      await deleteSyntheticOrg(solo.org.id);
    }
  });
});

describe("F4 C3: ordem única de trava e e-mail mestre", () => {
  let ctx: Ctx;
  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("c3-lock");
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("aceite 2: setUserRole × R06 simultâneos sobre o mesmo administrador não dão deadlock", async () => {
    const outcomes: string[] = [];
    for (let round = 0; round < 12; round += 1) {
      const b = await linkedUser(ctx, `race${round}`, "org_admin");
      const [role, off] = await Promise.allSettled([
        users.setUserRole(
          { organizationId: ctx.org.id, actorUserId: ctx.admin.id, userId: ctx.admin.id },
          b.user.id,
          { role: "member" },
        ),
        send(ctx, {
          target: `${BASE}/users/${b.external}/offboard`,
          scope: "users.offboard",
          body: {
            idempotency_key: nextKey("off"),
            reason_code: "termination",
            handover: { target_local_user_id: null },
          },
          human: randomUUID(),
        }).catch((e: unknown) => {
          throw e;
        }),
      ]);
      expect(role.status, `setUserRole rodada ${round}`).toBe("fulfilled");
      expect(off.status).toBe("fulfilled");
      outcomes.push(`${role.status}`);
    }
    expect(outcomes).toHaveLength(12);
  });

  it("aceite 2: POST /users/:id/master com alvo convite-pendente é recusado e o mestre não muda", async () => {
    const master = await linkedUser(ctx, "mestre", "org_admin");
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", master.user.id)
      .execute();
    const pending = await createSyntheticUser(
      ctx.org,
      `pend-${ctx.tag}@teste.invalid`,
      "org_admin",
    );
    await migrator
      .updateTable("users")
      .set({ status: "convite-pendente" })
      .where("id", "=", pending.id)
      .execute();

    await expect(
      users.setMasterEmail(
        { organizationId: ctx.org.id, actorUserId: ctx.admin.id, userId: ctx.admin.id },
        pending.id,
      ),
    ).rejects.toThrow(/usuário ativo/);
    expect((await userRow(master.user.id)).is_master_email).toBe(true);
    expect((await userRow(pending.id)).is_master_email).toBe(false);
  });
});
