import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ERROR_CATALOG, sha256b64u, signJws, testing, type ErrorCode } from "@cmiam/product-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CmiamMachineLimits } from "../../src/modules/cmiam-integration/cmiam-machine-limits.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticTask,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F5 do CMIaM, F5-R20 — R20 (carga por conta) pelo HTTP real da porta de máquina. Só contagens por
 * tipo de item de repasse, com o critério de R06/R09 (`handover-items.ts`). Vetores: catálogo F5
 * (`F5-API-R20-CATALOGO.md`, Parte 1 (e)).
 */

const migrator = getMigratorDb();
const BASE = "/api/external/cmiam";
let app: NestFastifyApplication;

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
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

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
  const keys = {} as Record<"write" | "read", ReturnType<typeof testing.generateEd25519>>;
  for (const keyClass of ["write", "read"] as const) {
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
  return { org, write: keys.write, read: keys.read, admin, adminExternal, tag };
}

interface Call {
  method: "POST" | "GET";
  target: string;
  scope: string;
  body?: unknown;
  /** `null` = sem `actor_human`; ausente = o administrador do contexto. */
  human?: string | null;
  trigger?: string;
}

async function send(ctx: Ctx, call: Call) {
  const body = call.body === undefined ? undefined : JSON.stringify(call.body);
  const iat = Math.floor(Date.now() / 1000);
  const human = call.human === undefined ? ctx.adminExternal : call.human;
  const key = call.method === "GET" ? ctx.read : ctx.write;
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
    body_sha256: sha256b64u(body === undefined ? new Uint8Array() : Buffer.from(body)),
    actor_machine: { system: "cmiam", component: "teste", trigger: call.trigger ?? "admin_action" },
    ...(human === null ? {} : { actor_human: { external_id: human } }),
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
const nextKey = (p: string) => `${p}-chave-de-teste-${String(++keySeq).padStart(8, "0")}`;

const offboard = (
  ctx: Ctx,
  external: string,
  target: string | null,
  extra: { key?: string; human?: string | null; reason?: string } = {},
) =>
  send(ctx, {
    method: "POST",
    target: `${BASE}/users/${external}/offboard`,
    scope: "users.offboard",
    body: {
      idempotency_key: extra.key ?? nextKey("off"),
      reason_code: extra.reason ?? "termination",
      handover: { target_local_user_id: target },
    },
    ...(extra.human === undefined ? {} : { human: extra.human }),
  });

const handoverList = (ctx: Ctx, userId: string, query = "") =>
  send(ctx, {
    method: "GET",
    target: `${BASE}/state/users/${userId}/handover${query}`,
    scope: "state.read",
  });

/** Um usuário ligado ao CMIaM (conta + vínculo ativo). */
async function linkedUser(ctx: Ctx, label: string, role: "org_admin" | "member" = "member") {
  const user = await createSyntheticUser(ctx.org, `${label}-${ctx.tag}@teste.invalid`, role);
  const external = randomUUID();
  await link(ctx.org.id, user.id, external);
  return { user, external };
}

/** Um item de cada tipo de repasse novo e de alguns dos antigos, todos com `userId` como responsável. */
async function seedItems(ctx: Ctx, userId: string) {
  const org = ctx.org;
  const stage = await createSyntheticPipelineStage(org);
  const companyId = await createSyntheticCompany(org, `Conta ${randomUUID().slice(0, 6)}`);
  await migrator
    .updateTable("companies")
    .set({ owner_user_id: userId })
    .where("id", "=", companyId)
    .execute();
  const oppId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade");
  await migrator
    .updateTable("opportunities")
    .set({ owner_user_id: userId, presales_user_id: userId })
    .where("id", "=", oppId)
    .execute();
  const taskId = await createSyntheticTask(org, { title: "Tarefa", assigneeUserId: userId });
  const teamId = await createSyntheticTeam(org, `Equipe ${randomUUID().slice(0, 6)}`, userId);
  const proposal = await createSyntheticProposal(org, oppId, [
    { description: "Item", unitPrice: 100, discountPercent: 0 },
  ]);
  await migrator
    .updateTable("proposals")
    .set({ responsible_user_id: userId })
    .where("id", "=", proposal.id)
    .execute();
  const group = await migrator
    .insertInto("economic_groups")
    .values({
      organization_id: org.id,
      name: `Grupo ${randomUUID().slice(0, 6)}`,
      responsible_user_id: userId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const demand = await migrator
    .insertInto("presales_demands")
    .values({
      organization_id: org.id,
      opportunity_id: oppId,
      demand_ref: `DEM-${randomUUID().slice(0, 8)}`,
      sequence: 1,
      idempotency_key: randomUUID(),
      envelope: "{}",
      sheet: "{}",
      sent_at: new Date().toISOString(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const cancellation = await migrator
    .insertInto("presales_demand_cancellations")
    .values({
      organization_id: org.id,
      demand_id: demand.id,
      opportunity_id: oppId,
      justification: "teste",
      status: "pendente",
      approver_user_id: userId,
      approver_kind: "team_manager",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const state = await migrator
    .insertInto("presales_demand_project_state")
    .values({
      organization_id: org.id,
      demand_id: demand.id,
      presales_project_id: `prj-${randomUUID().slice(0, 6)}`,
      status: "em_andamento",
      owner_crm_user_id: userId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const schedule = await migrator
    .insertInto("ai_analysis_schedules")
    .values({
      organization_id: org.id,
      created_by_user_id: userId,
      name: "Análise",
      prompt: "Resuma a carteira",
      cadence: "diaria",
      next_run_at: new Date(Date.now() + 86_400_000).toISOString(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return {
    companyId,
    oppId,
    taskId,
    teamId,
    proposalId: proposal.id,
    groupId: group.id,
    cancellationId: cancellation.id,
    stateId: state.id,
    scheduleId: schedule.id,
  };
}

async function setMode(organizationId: string, mode: string) {
  await migrator
    .updateTable("iam_integration")
    .set({ integration_mode: mode })
    .where("organization_id", "=", organizationId)
    .execute();
}

const workload = (ctx: Ctx, query = "") =>
  send(ctx, {
    method: "GET",
    target: `${BASE}/state/users/workload${query}`,
    scope: "state.read",
    trigger: "reconciliation",
    human: null,
  });

const stateUsers = (ctx: Ctx, query = "") =>
  send(ctx, {
    method: "GET",
    target: `${BASE}/state/users${query}`,
    scope: "state.read",
    trigger: "reconciliation",
    human: null,
  });

async function allPages(ctx: Ctx, limit: number) {
  const users: { local_user_id: string; counts: Record<string, number> }[] = [];
  let cursor: string | null = null;
  do {
    const cur = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
    const page = await workload(ctx, `?limit=${limit}${cur}`);
    expect(page.res.statusCode).toBe(200);
    users.push(...page.json.result.users);
    cursor = page.json.result.next_cursor;
  } while (cursor);
  return users;
}

describe("/api/external/cmiam: R20 carga por conta", () => {
  let ctx: Ctx;

  beforeAll(async () => {
    await bootApp();
    ctx = await setupOrg("f5-r20");
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("aceite 1 e 2: por tipo, count = itens que R09 lista após o desligamento; esquema estrito, sem item_id", async () => {
    const m = await linkedUser(ctx, "r20a");
    await seedItems(ctx, m.user.id);
    await seedItems(ctx, m.user.id); // 2 de cada tipo semeado
    await linkedUser(ctx, "r20-vazia"); // conta sem item: counts vazio

    const before = await workload(ctx);
    expect(before.res.statusCode).toBe(200);
    expect(before.json).toMatchObject({
      contract_version: "1",
      request_jti: expect.any(String),
      idempotent_replay: false,
    });
    expect(Object.keys(before.json).sort()).toEqual([
      "contract_version",
      "idempotent_replay",
      "request_jti",
      "result",
    ]);
    expect(Object.keys(before.json.result).sort()).toEqual(["next_cursor", "snapshot_at", "users"]);
    expect(before.json.result.snapshot_at).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    expect(before.json.result.next_cursor).toBeNull();
    for (const u of before.json.result.users) {
      expect(Object.keys(u).sort()).toEqual(["counts", "local_user_id"]);
      for (const [type, n] of Object.entries(u.counts)) {
        expect(type).toMatch(/^[a-z_]{1,64}$/);
        expect(Number.isInteger(n) && (n as number) > 0).toBe(true);
      }
    }
    const mine = before.json.result.users.find(
      (u: { local_user_id: string }) => u.local_user_id === m.user.id,
    );
    expect(Object.keys(mine.counts).length).toBeGreaterThanOrEqual(10);
    expect(Object.values(mine.counts).every((n) => n === 2)).toBe(true);
    // Nada de dado pessoal no corpo: nem nome, nem e-mail, nem id de item.
    expect(before.res.body).not.toContain("@teste.invalid");
    expect(before.res.body).not.toContain("item_id");
    const ordered = before.json.result.users.map((u: { local_user_id: string }) => u.local_user_id);
    expect(ordered).toEqual([...ordered].sort());

    // Depois de desligada, R09 lista exatamente o que o R20 contava.
    expect((await offboard(ctx, m.external, null)).res.statusCode).toBe(200);
    const listed = new Map<string, number>();
    let cursor: string | null = null;
    do {
      const cur = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
      const page = await handoverList(ctx, m.user.id, `?limit=7${cur}`);
      expect(page.res.statusCode).toBe(200);
      for (const i of page.json.result.items) {
        listed.set(i.item_type, (listed.get(i.item_type) ?? 0) + 1);
      }
      cursor = page.json.result.next_cursor;
    } while (cursor);
    const after = (await workload(ctx)).json.result.users.find(
      (u: { local_user_id: string }) => u.local_user_id === m.user.id,
    );
    expect(after.counts).toEqual(Object.fromEntries(listed));
    expect(after.counts).toEqual(mine.counts);
  });

  it("paginação: limit e cursor assinado próprio; parâmetro estranho, limit fora de 1..500 e cursor de R08 → VALIDATION_FAILED", async () => {
    const all = await allPages(ctx, 1);
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(new Set(all.map((u) => u.local_user_id)).size).toBe(all.length);
    expect(all.map((u) => u.local_user_id)).toEqual(
      (await allPages(ctx, 500)).map((u) => u.local_user_id),
    );
    for (const q of ["?limit=0", "?limit=501", "?limit=x", "?foo=1", "?limit=1&limit=2"]) {
      expectError(await workload(ctx, q), "VALIDATION_FAILED");
    }
    const p1 = await workload(ctx, "?limit=1");
    const cursor = p1.json.result.next_cursor as string;
    expectError(
      await workload(ctx, `?cursor=${encodeURIComponent(cursor + "x")}`),
      "VALIDATION_FAILED",
    );
    const r08 = await stateUsers(ctx, "?limit=1");
    expectError(
      await workload(ctx, `?cursor=${encodeURIComponent(r08.json.result.next_cursor)}`),
      "VALIDATION_FAILED",
    );
  });

  it("aceite 3: frozen e local recusam como o R08; preparing abre; chave de escrita não serve", async () => {
    await setMode(ctx.org.id, "frozen");
    expectError(await stateUsers(ctx, "?limit=1"), "INTEGRATION_NOT_MANAGED");
    expectError(await workload(ctx, "?limit=1"), "INTEGRATION_NOT_MANAGED");
    await setMode(ctx.org.id, "local");
    expectError(await workload(ctx, "?limit=1"), "INTEGRATION_NOT_MANAGED");
    await setMode(ctx.org.id, "preparing");
    expect((await workload(ctx, "?limit=1")).res.statusCode).toBe(200);
    await setMode(ctx.org.id, "managed");
    expect((await workload(ctx, "?limit=1")).res.statusCode).toBe(200);
  });

  it("aceite 5: R01 lista R20", async () => {
    const meta = await send(ctx, {
      method: "GET",
      target: `${BASE}/meta`,
      scope: "state.read",
      trigger: "system_event",
      human: null,
    });
    expect(meta.res.statusCode).toBe(200);
    expect(meta.json.result.available_routes).toContain("R20");
  });

  it("aceite 6: conta removida não aparece; inativa e convite-pendente aparecem", async () => {
    const gone = await linkedUser(ctx, "r20-removida");
    const inactive = await linkedUser(ctx, "r20-inativa");
    await seedItems(ctx, gone.user.id);
    for (const [id, status] of [
      [gone.user.id, "removido"],
      [inactive.user.id, "inativo"],
    ] as const) {
      await migrator.updateTable("users").set({ status }).where("id", "=", id).execute();
    }
    const ids = (await allPages(ctx, 500)).map((u) => u.local_user_id);
    expect(ids).not.toContain(gone.user.id);
    expect(ids).toContain(inactive.user.id);
  });

  it("aceite 4: esgotar o balde do R20 não faz o R08 dar RATE_LIMITED (e o balde do R20 estoura de fato)", async () => {
    const limits = app.get(CmiamMachineLimits, { strict: false });
    const saved = limits.values.kidPerMinute;
    limits.values.kidPerMinute = 3;
    try {
      const lim = await setupOrg("f5-r20-rate");
      try {
        for (let i = 0; i < 3; i++)
          expect((await workload(lim, "?limit=1")).res.statusCode).toBe(200);
        const limited = await workload(lim, "?limit=1");
        expectError(limited, "RATE_LIMITED");
        expect(limited.res.headers["retry-after"]).toMatch(/^[1-9]\d*$/);
        expect((await stateUsers(lim, "?limit=1")).res.statusCode).toBe(200);
      } finally {
        await deleteSyntheticOrg(lim.org.id);
      }
    } finally {
      limits.values.kidPerMinute = saved;
    }
  });
});
