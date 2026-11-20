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
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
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
 * F4 do CMIaM, C2 — R06 (desligamento com repasse) e R09 (itens de repasse) pelo HTTP real da porta
 * de máquina, mais o desligamento LOCAL que usa o mesmo núcleo (trava, contagem de administrador,
 * commit antes de revogar). Vetores: CMIaM `docs/03-api-de-maquina.md` (R06, R09, §6, §12 itens
 * 8, 9, 10, 20 e 27).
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

async function usersService(): Promise<UsersTeamsService> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, UsersTeamsModule],
  }).compile();
  return moduleRef.get(UsersTeamsService);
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

type Seed = Awaited<ReturnType<typeof seedItems>>;

/** Quem responde por cada item semeado, tipo a tipo. */
async function owners(seed: Seed) {
  const one = async <T>(q: Promise<T | undefined>) => q;
  const [company, opp, task, team, proposal, group, cancellation, state, schedule] =
    await Promise.all([
      one(
        migrator
          .selectFrom("companies")
          .select("owner_user_id as v")
          .where("id", "=", seed.companyId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("opportunities")
          .select(["owner_user_id", "presales_user_id"])
          .where("id", "=", seed.oppId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("tasks")
          .select("assignee_user_id as v")
          .where("id", "=", seed.taskId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("teams")
          .select("manager_user_id as v")
          .where("id", "=", seed.teamId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("proposals")
          .select("responsible_user_id as v")
          .where("id", "=", seed.proposalId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("economic_groups")
          .select("responsible_user_id as v")
          .where("id", "=", seed.groupId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("presales_demand_cancellations")
          .select("approver_user_id as v")
          .where("id", "=", seed.cancellationId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("presales_demand_project_state")
          .select("owner_crm_user_id as v")
          .where("id", "=", seed.stateId)
          .executeTakeFirst(),
      ),
      one(
        migrator
          .selectFrom("ai_analysis_schedules")
          .select(["created_by_user_id as v", "enabled"])
          .where("id", "=", seed.scheduleId)
          .executeTakeFirst(),
      ),
    ]);
  return {
    company_owner: company?.v,
    opportunity_owner: opp?.owner_user_id,
    opportunity_presales: opp?.presales_user_id,
    task_assignee: task?.v,
    team_manager: team?.v,
    proposal_responsible: proposal?.v,
    economic_group_responsible: group?.v,
    presales_cancellation_approver: cancellation?.v,
    crm_owner: state?.v,
    ai_schedule_owner: schedule?.v,
    scheduleEnabled: schedule?.enabled,
  };
}
const ITEM_TYPES = [
  "company_owner",
  "opportunity_owner",
  "opportunity_presales",
  "task_assignee",
  "team_manager",
  "proposal_responsible",
  "economic_group_responsible",
  "presales_cancellation_approver",
  "crm_owner",
  "ai_schedule_owner",
] as const;

// ===========================================================================================
// R06 / R09 pela porta de máquina
// ===========================================================================================

describe("/api/external/cmiam: R06 desligamento com repasse e R09", () => {
  let ctx: Ctx;
  let service: UsersTeamsService;

  beforeAll(async () => {
    await bootApp();
    service = await usersService();
    ctx = await setupOrg("c2-r06");
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(ctx.org.id);
  });

  it("aceite 1: LAST_ADMIN_PROTECTED não muda nada nem as sessões; convite-pendente não conta como administrador", async () => {
    const solo = await setupOrg("c2-last");
    try {
      const pending = await createSyntheticUser(
        solo.org,
        `p-${solo.tag}@teste.invalid`,
        "org_admin",
      );
      await migrator
        .updateTable("users")
        .set({ status: "convite-pendente" })
        .where("id", "=", pending.id)
        .execute();
      const sid = await session(solo, solo.admin.id);
      const key = nextKey("last");

      const refused = await offboard(solo, solo.adminExternal, null, { key, human: randomUUID() });
      expectError(refused, "LAST_ADMIN_PROTECTED");
      expect((await userRow(solo.admin.id)).status).toBe("ativo");
      expect((await sessionRow(sid)).revoked_at).toBeNull();
      expect(await audits(solo.org.id, "cmiam.refused.last_admin_protected")).toHaveLength(1);

      // Outro administrador ATIVO aparece: a MESMA chave agora passa (recusa de estado não fica presa à chave).
      await linkedUser(solo, "o", "org_admin");
      const ok = await offboard(solo, solo.adminExternal, null, { key, human: randomUUID() });
      expect(ok.res.statusCode).toBe(200);
      expect((await userRow(solo.admin.id)).status).toBe("inativo");
      expect((await sessionRow(sid)).revoked_reason).toBe("cmiam-offboard");
    } finally {
      await deleteSyntheticOrg(solo.org.id);
    }
  });

  it("aceite 1: dois R06 simultâneos sobre os dois últimos administradores deixam ao menos um ativo", async () => {
    const two = await setupOrg("c2-race");
    try {
      const b = await linkedUser(two, "b", "org_admin");
      const results = await Promise.all([
        offboard(two, two.adminExternal, null, { human: randomUUID() }),
        offboard(two, b.external, null, { human: randomUUID() }),
      ]);
      expect(results.map((r) => r.res.statusCode).sort()).toEqual([200, 409]);
      const refused = results.find((r) => r.res.statusCode === 409)!;
      expectError(refused, "LAST_ADMIN_PROTECTED");
      const ativos = await migrator
        .selectFrom("users")
        .select("id")
        .where("organization_id", "=", two.org.id)
        .where("role", "=", "org_admin")
        .where("status", "=", "ativo")
        .execute();
      expect(ativos).toHaveLength(1);
    } finally {
      await deleteSyntheticOrg(two.org.id);
    }
  });

  it("com destino válido move os treze tipos de uma vez, revoga sessões depois do commit e audita sem dado pessoal", async () => {
    const m = await linkedUser(ctx, "m");
    const dest = await createSyntheticUser(ctx.org, `d-${ctx.tag}@teste.invalid`);
    const seed = await seedItems(ctx, m.user.id);
    const sid = await session(ctx, m.user.id);

    const r = await offboard(ctx, m.external, dest.id);
    expect(r.res.statusCode).toBe(200);
    const result = r.json.result;
    expect(result).toMatchObject({
      external_id: m.external,
      local_user_id: m.user.id,
      account_status: "inactive",
      sessions_revoked: true,
      alert_raised: false,
    });
    expect(result.summary.parked).toBe(0);
    expect(result.summary.moved).toBeGreaterThanOrEqual(ITEM_TYPES.length);
    expect(result.item_result.map((i: { item_ref: string }) => i.item_ref).sort()).toEqual(
      [...new Set(ITEM_TYPES)].sort(),
    );
    const now = await owners(seed);
    for (const type of ITEM_TYPES) expect(now[type], type).toBe(dest.id);

    const row = await userRow(m.user.id);
    expect(row.status).toBe("inativo");
    expect(row.deactivation_reason).toBe("termination");
    expect((await sessionRow(sid)).revoked_reason).toBe("cmiam-offboard");
    const [audit] = await audits(ctx.org.id, "cmiam.user.offboard");
    expect(audit).toBeDefined();
    expect(JSON.stringify(audit!.changes)).not.toContain("@teste.invalid");
    // Replay da mesma chave: mesma resposta, sem repetir o efeito.
    const key = nextKey("replay");
    const m2 = await linkedUser(ctx, "m2");
    const first = await offboard(ctx, m2.external, null, { key });
    const again = await offboard(ctx, m2.external, null, { key });
    expect(first.res.statusCode).toBe(200);
    expect(again.json.idempotent_replay).toBe(true);
  });

  it("aceite 2: destino inválido desliga e deixa os itens parked/target_invalid; a repetição com nova chave move todos, inclusive crm_owner e ai_schedule_owner", async () => {
    const m = await linkedUser(ctx, "inv");
    const gone = await createSyntheticUser(ctx.org, `gone-${ctx.tag}@teste.invalid`);
    await migrator
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", gone.id)
      .execute();
    const good = await createSyntheticUser(ctx.org, `good-${ctx.tag}@teste.invalid`);
    const seed = await seedItems(ctx, m.user.id);

    const first = await offboard(ctx, m.external, gone.id);
    expect(first.res.statusCode).toBe(200);
    expect(first.json.result.account_status).toBe("inactive");
    expect(first.json.result.alert_raised).toBe(true);
    expect(first.json.result.summary.moved).toBe(0);
    for (const item of first.json.result.item_result) {
      expect(item).toMatchObject({ outcome: "parked", parked_reason: "target_invalid" });
    }
    let now = await owners(seed);
    for (const type of ITEM_TYPES) expect(now[type], type).toBe(m.user.id);
    // Decisão do dono 19/11: o agendamento CONTINUA rodando em nome do desligado até o repasse.
    expect(now.scheduleEnabled).toBe(true);

    const listed = await handoverList(ctx, m.user.id);
    expect(listed.res.statusCode).toBe(200);
    const types = new Set(listed.json.result.items.map((i: { item_type: string }) => i.item_type));
    expect(types).toEqual(new Set(ITEM_TYPES));
    expect(
      listed.json.result.items.every(
        (i: { parked_reason: string }) => i.parked_reason === "target_invalid",
      ),
    ).toBe(true);
    // R08 mostra a contagem de itens parados.
    const state = await send(ctx, {
      method: "GET",
      target: `${BASE}/state/users?limit=500`,
      scope: "state.read",
    });
    const row = state.json.result.users.find(
      (u: { local_user_id: string }) => u.local_user_id === m.user.id,
    );
    expect(row.parked_item_count).toBeGreaterThanOrEqual(ITEM_TYPES.length);

    const second = await offboard(ctx, m.external, good.id);
    expect(second.res.statusCode).toBe(200);
    expect(second.json.result.account_status).toBe("unchanged");
    expect(second.json.result.summary.parked).toBe(0);
    now = await owners(seed);
    for (const type of ITEM_TYPES) expect(now[type], type).toBe(good.id);
    const after = await handoverList(ctx, m.user.id);
    expect(after.json.result.items).toEqual([]);
    const remaining = await migrator
      .selectFrom("iam_handover_parked")
      .select("item_type")
      .where("local_user_id", "=", m.user.id)
      .execute();
    expect(remaining).toEqual([]);
  });

  it("sem destino: no_target; destino sem business.write: só ai_schedule_owner fica target_invalid e o resto move", async () => {
    const noTarget = await linkedUser(ctx, "nt");
    const seedA = await seedItems(ctx, noTarget.user.id);
    const a = await offboard(ctx, noTarget.external, null);
    expect(a.res.statusCode).toBe(200);
    for (const item of a.json.result.item_result) expect(item.parked_reason).toBe("no_target");
    expect((await owners(seedA)).crm_owner).toBe(noTarget.user.id);

    const m = await linkedUser(ctx, "nw");
    const seedB = await seedItems(ctx, m.user.id);
    // Membro sem perfil: não tem business.write, então não pode criar agendamento de IA.
    const limited = await createSyntheticUser(ctx.org, `lim-${ctx.tag}@teste.invalid`);
    await migrator
      .updateTable("users")
      .set({ permission_profile_id: null })
      .where("id", "=", limited.id)
      .execute();
    const b = await offboard(ctx, m.external, limited.id);
    expect(b.res.statusCode).toBe(200);
    const parked = b.json.result.item_result.filter(
      (i: { outcome: string }) => i.outcome === "parked",
    );
    expect(parked).toEqual([
      expect.objectContaining({ item_ref: "ai_schedule_owner", parked_reason: "target_invalid" }),
    ]);
    const now = await owners(seedB);
    expect(now.ai_schedule_owner).toBe(m.user.id);
    expect(now.scheduleEnabled).toBe(true);
    expect(now.crm_owner).toBe(limited.id);
    expect(now.proposal_responsible).toBe(limited.id);
  });

  it("transfer_error: o tipo que falha volta pelo savepoint e não desfaz os outros nem o desligamento", async () => {
    const m = await linkedUser(ctx, "te");
    const dest = await createSyntheticUser(ctx.org, `te-d-${ctx.tag}@teste.invalid`);
    const seed = await seedItems(ctx, m.user.id);
    // Um gatilho que recusa só o repasse das propostas.
    const fn = `c2_block_${randomUUID().slice(0, 8)}`;
    await sql`create function ${sql.id(fn)}() returns trigger language plpgsql as $$ begin if new.responsible_user_id is distinct from old.responsible_user_id then raise exception 'bloqueado'; end if; return new; end $$`.execute(
      migrator,
    );
    await sql`create trigger ${sql.id(fn)} before update on proposals for each row execute function ${sql.id(fn)}()`.execute(
      migrator,
    );
    try {
      const r = await offboard(ctx, m.external, dest.id);
      expect(r.res.statusCode).toBe(200);
      const parked = r.json.result.item_result.filter(
        (i: { outcome: string }) => i.outcome === "parked",
      );
      expect(parked).toEqual([
        expect.objectContaining({
          item_ref: "proposal_responsible",
          parked_reason: "transfer_error",
        }),
      ]);
      const now = await owners(seed);
      expect(now.proposal_responsible).toBe(m.user.id);
      expect(now.company_owner).toBe(dest.id);
      expect(now.crm_owner).toBe(dest.id);
      expect((await userRow(m.user.id)).status).toBe("inativo");
    } finally {
      await sql`drop trigger ${sql.id(fn)} on proposals`.execute(migrator);
      await sql`drop function ${sql.id(fn)}()`.execute(migrator);
    }
  });

  it("SEC-2 achado 6: master_retained também invalida os códigos CRM- e as liberações da conta", async () => {
    const m = await setupOrg("sec2-master");
    try {
      const master = await linkedUser(m, "mestre6", "org_admin");
      await migrator
        .updateTable("users")
        .set({ is_master_email: true })
        .where("id", "=", master.user.id)
        .execute();
      const dest = await createSyntheticUser(m.org, `d6-${m.tag}@teste.invalid`);
      await migrator
        .insertInto("iam_contingency_code")
        .values({
          organization_id: m.org.id,
          code_id: randomUUID(),
          local_user_id: master.user.id,
          code_mac: Buffer.alloc(32, 1),
          pepper_id: "p1",
          identity_epoch: "1",
        })
        .execute();
      await migrator
        .insertInto("iam_temporary_access")
        .values({
          organization_id: m.org.id,
          local_user_id: master.user.id,
          grant_type: "mfa_waiver",
          granted_by_local_user_id: m.admin.id,
          target_is_admin: false,
          code_mac: Buffer.alloc(32, 2),
          pepper_id: "p1",
          reason: "queda do login único, preciso entrar para fechar o mês",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        })
        .execute();

      const r = await offboard(m, master.external, dest.id, { human: randomUUID() });
      expect(r.json.result.master_retained).toBe(true);
      expect(
        await migrator
          .selectFrom("iam_contingency_code")
          .selectAll()
          .where("local_user_id", "=", master.user.id)
          .execute(),
      ).toHaveLength(0);
      const [lib] = await migrator
        .selectFrom("iam_temporary_access")
        .selectAll()
        .where("local_user_id", "=", master.user.id)
        .execute();
      expect(lib!.revoked_at).not.toBeNull();
    } finally {
      await deleteSyntheticOrg(m.org.id);
    }
  });

  it("aceite 2: conta mestre mantém a conta, derruba as sessões, não repassa e conclui depois da troca do titular", async () => {
    const m = await setupOrg("c2-master");
    try {
      const master = await linkedUser(m, "mestre", "org_admin");
      await migrator
        .updateTable("users")
        .set({ is_master_email: true })
        .where("id", "=", master.user.id)
        .execute();
      const dest = await createSyntheticUser(m.org, `d-${m.tag}@teste.invalid`);
      const seed = await seedItems(m, master.user.id);
      const sid = await session(m, master.user.id);

      const first = await offboard(m, master.external, dest.id, { human: randomUUID() });
      expect(first.res.statusCode).toBe(200);
      expect(first.json.result).toMatchObject({
        account_status: "unchanged",
        master_retained: true,
        master_transfer_required: true,
        sessions_revoked: true,
        alert_raised: true,
        item_result: [],
      });
      expect((await userRow(master.user.id)).status).toBe("ativo");
      expect((await sessionRow(sid)).revoked_at).not.toBeNull();
      expect((await owners(seed)).company_owner).toBe(master.user.id);

      // O administrador local indica o novo titular (`POST /users/:id/master`); o anterior perde a marca.
      await service.setMasterEmail(
        { organizationId: m.org.id, actorUserId: m.admin.id, userId: m.admin.id },
        m.admin.id,
      );
      expect((await userRow(master.user.id)).is_master_email).toBe(false);

      const second = await offboard(m, master.external, dest.id, { human: randomUUID() });
      expect(second.res.statusCode).toBe(200);
      expect(second.json.result).toMatchObject({
        account_status: "inactive",
        sessions_revoked: true,
      });
      expect(second.json.result.master_retained).toBeUndefined();
      expect((await userRow(master.user.id)).status).toBe("inativo");
      const now = await owners(seed);
      for (const type of ITEM_TYPES) expect(now[type], type).toBe(dest.id);
    } finally {
      await deleteSyntheticOrg(m.org.id);
    }
  });

  it("recusas na ordem do contrato: vínculo, terminal, autoação e esquema", async () => {
    const m = await linkedUser(ctx, "rec");
    const sid = await session(ctx, m.user.id);
    expectError(await offboard(ctx, randomUUID(), null), "ACCOUNT_LINK_NOT_FOUND");

    // Autoação: o `external_id` do autor é o do vínculo do alvo.
    const self = await offboard(ctx, m.external, null, { human: m.external });
    expectError(self, "SELF_ACTION_FORBIDDEN");
    expect((await userRow(m.user.id)).status).toBe("ativo");
    expect((await sessionRow(sid)).revoked_at).toBeNull();

    const removed = await linkedUser(ctx, "rem");
    await migrator
      .updateTable("users")
      .set({ status: "removido" })
      .where("id", "=", removed.user.id)
      .execute();
    expectError(await offboard(ctx, removed.external, null), "USER_TERMINAL");

    const bad = await send(ctx, {
      method: "POST",
      target: `${BASE}/users/${m.external}/offboard`,
      scope: "users.offboard",
      body: { idempotency_key: nextKey("bad"), reason_code: "termination" },
    });
    expectError(bad, "VALIDATION_FAILED");
    const badReason = await offboard(ctx, m.external, null, { reason: "outro" });
    expectError(badReason, "VALIDATION_FAILED");
  });

  it("R09: lista só o que ficou com conta desligada, em páginas com cursor assinado preso à conta", async () => {
    const m = await linkedUser(ctx, "r09");
    await seedItems(ctx, m.user.id);
    // Conta ativa: nada parado.
    const active = await handoverList(ctx, m.user.id);
    expect(active.json.result.items).toEqual([]);

    await offboard(ctx, m.external, null);
    const p1 = await handoverList(ctx, m.user.id, "?limit=4");
    expect(p1.res.statusCode).toBe(200);
    expect(p1.json.result.items).toHaveLength(4);
    expect(p1.json.result.next_cursor).toBeTruthy();
    const seen = new Set<string>();
    let cursor: string | null = p1.json.result.next_cursor;
    for (const i of p1.json.result.items) seen.add(`${i.item_type}:${i.item_id}`);
    while (cursor) {
      const page = await handoverList(
        ctx,
        m.user.id,
        `?limit=4&cursor=${encodeURIComponent(cursor)}`,
      );
      expect(page.res.statusCode).toBe(200);
      for (const i of page.json.result.items) seen.add(`${i.item_type}:${i.item_id}`);
      cursor = page.json.result.next_cursor;
    }
    expect(seen.size).toBe(ITEM_TYPES.length);

    expectError(
      await handoverList(
        ctx,
        m.user.id,
        `?cursor=${encodeURIComponent(p1.json.result.next_cursor + "x")}`,
      ),
      "VALIDATION_FAILED",
    );
    const other = await linkedUser(ctx, "r09b");
    await offboard(ctx, other.external, null);
    expectError(
      await handoverList(
        ctx,
        other.user.id,
        `?cursor=${encodeURIComponent(p1.json.result.next_cursor)}`,
      ),
      "VALIDATION_FAILED",
    );
    expectError(await handoverList(ctx, randomUUID()), "LOCAL_USER_NOT_FOUND");
  });

  it("teto: o 3º R06 da hora vira RATE_LIMITED com Retry-After, alerta uma vez e o replay não conta", async () => {
    const lim = await setupOrg("c2-rate");
    process.env["CMIAM_R06_MAX_PER_HOUR"] = "2";
    try {
      const users = [
        await linkedUser(lim, "r1"),
        await linkedUser(lim, "r2"),
        await linkedUser(lim, "r3"),
      ];
      const key = nextKey("rate");
      const a = await offboard(lim, users[0]!.external, null, { key });
      const b = await offboard(lim, users[1]!.external, null);
      expect([a.res.statusCode, b.res.statusCode]).toEqual([200, 200]);
      const replay = await offboard(lim, users[0]!.external, null, { key });
      expect(replay.res.statusCode).toBe(200);

      const third = await offboard(lim, users[2]!.external, null);
      expectError(third, "RATE_LIMITED");
      expect(Number(third.res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
      expect((await userRow(users[2]!.user.id)).status).toBe("ativo");
      const fourth = await offboard(lim, users[2]!.external, null);
      expectError(fourth, "RATE_LIMITED");
      expect(await audits(lim.org.id, "cmiam.refused.rate_limited")).toHaveLength(2);
      const alerts = await migrator
        .selectFrom("notifications")
        .select("id")
        .where("organization_id", "=", lim.org.id)
        .where("title", "=", "Teto de desligamentos pelo login único atingido")
        .where("user_id", "=", lim.admin.id)
        .execute();
      expect(alerts).toHaveLength(1);
    } finally {
      delete process.env["CMIAM_R06_MAX_PER_HOUR"];
      await deleteSyntheticOrg(lim.org.id);
    }
  });
});

// ===========================================================================================
// Desligamento LOCAL: mesmo núcleo, comportamento preservado
// ===========================================================================================

describe("desligamento local (UsersTeamsService.deactivateUser) com o núcleo compartilhado", () => {
  let service: UsersTeamsService;
  beforeAll(async () => {
    service = await usersService();
  });

  it("recusa de último administrador não derruba as sessões; convite-pendente não conta; com outro ativo desliga e revoga depois", async () => {
    const org = await createSyntheticOrg("c2-local");
    const ctx = { org } as Ctx;
    try {
      const solo = await createSyntheticUser(org, "solo@c2-local.test", "org_admin");
      const pending = await createSyntheticUser(org, "pend@c2-local.test", "org_admin");
      await migrator
        .updateTable("users")
        .set({ status: "convite-pendente" })
        .where("id", "=", pending.id)
        .execute();
      const sid = await session(ctx, solo.id);
      const actor = { organizationId: org.id, userId: pending.id, actorUserId: pending.id };

      await expect(service.deactivateUser(actor, solo.id, {})).rejects.toThrow(
        /administrador ativo/i,
      );
      expect((await userRow(solo.id)).status).toBe("ativo");
      expect((await sessionRow(sid)).revoked_at).toBeNull();

      await createSyntheticUser(org, "second@c2-local.test", "org_admin");
      const done = await service.deactivateUser(actor, solo.id, { reason: "saiu" });
      expect(done).toMatchObject({ status: "inativo", sessoesRevogadas: true });
      expect((await sessionRow(sid)).revoked_reason).toBe("desativacao");
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });

  it("repasse local continua tudo ou nada nas oito colunas; titular do e-mail mestre fica, perde as sessões e pede a troca", async () => {
    const org = await createSyntheticOrg("c2-local-2");
    const ctx = { org } as Ctx;
    try {
      const admin = await createSyntheticUser(org, "admin@c2-local2.test", "org_admin");
      const master = await createSyntheticUser(org, "mestre@c2-local2.test", "org_admin");
      await migrator
        .updateTable("users")
        .set({ is_master_email: true })
        .where("id", "=", master.id)
        .execute();
      const member = await createSyntheticUser(org, "m@c2-local2.test");
      const dest = await createSyntheticUser(org, "d@c2-local2.test");
      const companyId = await createSyntheticCompany(org, "Conta local");
      await migrator
        .updateTable("companies")
        .set({ owner_user_id: member.id })
        .where("id", "=", companyId)
        .execute();
      const proposalOwner = await migrator
        .insertInto("economic_groups")
        .values({ organization_id: org.id, name: "Grupo local", responsible_user_id: member.id })
        .returning("id")
        .executeTakeFirstOrThrow();
      const actor = { organizationId: org.id, userId: admin.id, actorUserId: admin.id };

      const moved = await service.deactivateUser(
        actor,
        member.id,
        { reassignToUserId: dest.id },
        admin.email,
      );
      expect(moved.reassigned).toMatchObject({ companies: 1 });
      expect(
        (
          await migrator
            .selectFrom("companies")
            .select("owner_user_id")
            .where("id", "=", companyId)
            .executeTakeFirstOrThrow()
        ).owner_user_id,
      ).toBe(dest.id);
      // O desligamento local NÃO move os tipos novos (são do R06).
      expect(
        (
          await migrator
            .selectFrom("economic_groups")
            .select("responsible_user_id")
            .where("id", "=", proposalOwner.id)
            .executeTakeFirstOrThrow()
        ).responsible_user_id,
      ).toBe(member.id);

      const sid = await session(ctx, master.id);
      const out = await service.deactivateUser(actor, master.id, {});
      expect(out).toMatchObject({
        masterRetained: true,
        masterTransferRequired: true,
        status: "ativo",
      });
      expect((await userRow(master.id)).status).toBe("ativo");
      expect((await sessionRow(sid)).revoked_at).not.toBeNull();
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });
});
