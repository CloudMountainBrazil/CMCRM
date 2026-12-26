import { appendFileSync } from "node:fs";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AiActionExecutorService } from "../../src/modules/ai-action-execution/ai-action-executor.service.js";
import { AiActionsModule } from "../../src/modules/ai-actions/ai-actions.module.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import { CommunicationsService } from "../../src/modules/communications/communications.service.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  linkSyntheticCompanyPerson,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Quem alcança a ação da IA sobre CONTATO (tabela da QUALITY de 26/12,
 * comparacoes/cmcrm-alcance-acao-ia.md; uma linha de teste por linha da tabela). Vale o perfil de
 * HOJE, trocado aqui DEPOIS da aprovação. Cada célula é "leitura/desfazer", pela rota, com cargo e
 * com telefone. `d27` é o que a d27f4ce4 respondia (mesma matriz rodada contra o serviço dela):
 * nenhuma célula de hoje pode dar mais do que lá.
 */
const S = "sim/sim";
const N = "não/404";
const R = "sim/403";
const F = "não/403";

const COLUMNS = ["sem responsável", "dele", "da equipe", "outra equipe", "apagado"] as const;
type Column = (typeof COLUMNS)[number];
type Cells = [string, string, string, string, string];
type Field = "title" | "phone";
type Profile =
  | "executivo-comercial"
  | "visualizador"
  | "pre-vendas"
  | "gestor-comercial"
  | "diretor-comercial"
  | "proprio"
  | "antigo"
  | "sem-perfil"
  | "administrador";

interface Row {
  line: string;
  today: Profile;
  /** Perfil com que a própria pessoa aprovou; ausente = quem aprovou foi outra. */
  approvedAs?: Profile;
  manages: boolean;
  now: Cells;
  d27: Cells;
}

const ALL: Cells = [S, S, S, S, S];
const OWN: Cells = [N, S, N, N, N];
const TEAM: Cells = [N, S, S, N, N];
const APPROVED: Cells = [S, S, S, S, N];

const ROWS: Row[] = [
  { line: "1", today: "executivo-comercial", manages: true, now: OWN, d27: OWN },
  {
    line: "2",
    today: "executivo-comercial",
    approvedAs: "gestor-comercial",
    manages: true,
    now: OWN,
    d27: OWN,
  },
  { line: "3", today: "visualizador", manages: true, now: [F, R, F, F, F], d27: [F, R, F, F, F] },
  {
    line: "4",
    today: "visualizador",
    approvedAs: "gestor-comercial",
    manages: true,
    now: [F, R, F, F, F],
    d27: [F, R, F, F, F],
  },
  { line: "5", today: "pre-vendas", manages: false, now: OWN, d27: [S, S, S, S, N] },
  { line: "5 (a)", today: "pre-vendas", manages: true, now: TEAM, d27: [S, S, S, S, N] },
  {
    line: "6",
    today: "pre-vendas",
    approvedAs: "executivo-comercial",
    manages: false,
    now: APPROVED,
    d27: [S, S, S, S, N],
  },
  { line: "7", today: "gestor-comercial", manages: true, now: TEAM, d27: [S, S, S, S, N] },
  {
    line: "8",
    today: "gestor-comercial",
    approvedAs: "executivo-comercial",
    manages: true,
    now: APPROVED,
    d27: [S, S, S, S, N],
  },
  { line: "9 (perfil próprio)", today: "proprio", manages: true, now: OWN, d27: [S, S, S, S, N] },
  {
    line: "9 (sem perfil)",
    today: "sem-perfil",
    manages: true,
    now: [F, R, F, F, F],
    d27: [R, R, R, R, F],
  },
  {
    line: "10 (perfil próprio)",
    today: "proprio",
    approvedAs: "gestor-comercial",
    manages: true,
    now: OWN,
    d27: [S, S, S, S, N],
  },
  {
    line: "10 (sem perfil)",
    today: "sem-perfil",
    approvedAs: "gestor-comercial",
    manages: true,
    now: [F, R, F, F, F],
    d27: [R, R, R, R, F],
  },
  { line: "11 (diretor)", today: "diretor-comercial", manages: false, now: ALL, d27: ALL },
  {
    line: "11 (administrador)",
    today: "administrador",
    approvedAs: "executivo-comercial",
    manages: false,
    now: ALL,
    d27: ALL,
  },
  { line: "11 (perfil antigo)", today: "antigo", manages: false, now: ALL, d27: ALL },
];

const OLD = { title: "CARGO-ANTIGO", phone: "3333-0000" };
const OLD_PHONE = "+55 11 3333-0000";

let app: NestFastifyApplication;
let acting: { org: SyntheticOrg; user: SyntheticUser };
const orgs: string[] = [];

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      AiActionsModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (context: ExecutionContext) => {
        const req = context.switchToHttp().getRequest();
        const { org, user } = acting;
        req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
        req.authClaims = { email: user.email, sub: user.id };
        return true;
      },
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

async function setProfile(org: SyntheticOrg, user: SyntheticUser, profile: Profile) {
  const db = getMigratorDb();
  const set = (values: { permission_profile_id?: string | null; role?: "org_admin" | "member" }) =>
    db.updateTable("users").set(values).where("id", "=", user.id).execute();
  if (profile === "administrador") {
    await set({ role: "org_admin" });
    return;
  }
  if (profile === "sem-perfil") {
    await set({ permission_profile_id: null });
    return;
  }
  if (profile !== "proprio" && profile !== "antigo") {
    return assignProfileBySlug(org, user.id, profile);
  }
  const base = await db
    .selectFrom("permission_profiles")
    .select("job_role")
    .where("organization_id", "=", org.id)
    .where("slug", "=", "executivo-comercial")
    .executeTakeFirstOrThrow();
  const created = await db
    .insertInto("permission_profiles")
    .values({
      organization_id: org.id,
      slug: profile,
      name: profile,
      job_role: base.job_role,
      capabilities: JSON.stringify(["business.write"]),
      is_system: false,
      data_scope: profile === "antigo" ? "legacy" : "own",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await set({ permission_profile_id: created.id });
}

function executor(): AiActionExecutorService {
  const opportunities = new OpportunitiesService(getAppDb(), null as never, null as never);
  const people = new PeopleService(getAppDb(), null as never);
  return new AiActionExecutorService(
    getAppDb(),
    new AiRunsService(getAppDb()),
    null as never,
    null as never,
    opportunities,
    new CommunicationsService(getAppDb(), null as never, opportunities, people, null as never),
    people,
    null as never,
    null as never,
  );
}

/** Uma resposta de e-mail aprovada que muda o campo de um contato (ou o cria, `newSender`). */
async function scenario(opts: {
  approvedAs?: Profile;
  manages?: boolean;
  field?: Field;
  owner?: "nobody" | "viewer" | "teammate" | "stranger";
  newSender?: boolean;
}) {
  const { field = "title", owner = "stranger", manages = true } = opts;
  const org = await createSyntheticOrg("alcance");
  orgs.push(org.id);
  const domain = `${org.id}.ia.test`;
  const user = (name: string) => createSyntheticUser(org, `${name}@${domain}`, "member");
  const viewer = await user("olha");
  const approverOther = await user("aprova");
  const teammate = await user("equipe");
  const stranger = await user("fora");
  const db = getMigratorDb();
  const team = await createSyntheticTeam(org, "Equipe", manages ? viewer.id : stranger.id);
  await assignUserToTeam(viewer.id, team);
  await assignUserToTeam(teammate.id, team);
  const otherTeam = await createSyntheticTeam(org, "Outra equipe", stranger.id);
  await assignUserToTeam(stranger.id, otherTeam);
  if (opts.approvedAs) await setProfile(org, viewer, opts.approvedAs);
  const approver = opts.approvedAs ? viewer : approverOther;
  const companyId = await createSyntheticCompany(org, "Conta");
  await db
    .updateTable("companies")
    .set({ owner_user_id: stranger.id })
    .where("id", "=", companyId)
    .execute();
  const email = "ana@cliente.test";
  await db
    .insertInto("communications")
    .values({
      organization_id: org.id,
      contact_name: "Ana",
      contact_email: email,
      company_id: companyId,
      assignee_user_id: approver.id,
      created_by_user_id: approver.id,
    })
    .execute();
  const owners = { nobody: null, viewer: viewer.id, teammate: teammate.id, stranger: stranger.id };
  if (!opts.newSender) {
    const personId = await createSyntheticPerson(org, "Ana", [email]);
    await db
      .updateTable("people")
      .set({ owner_user_id: owners[owner], title: OLD.title, phones: [OLD_PHONE] })
      .where("id", "=", personId)
      .execute();
    await linkSyntheticCompanyPerson(org, companyId, personId);
  }
  const result = await executor().execute(
    {
      tenantContext: tenantOf(org, approver),
      viewerEmail: approver.email,
      approvalId: null,
      relatedLeadId: null,
      relatedOpportunityId: null,
      relatedCompanyId: companyId,
      performedByUserId: approver.id,
    },
    null as never,
    "draft_communication_reply",
    {
      body: "Resposta",
      contactUpdate: {
        email,
        name: "Ana",
        field,
        value: field === "title" ? "Diretora" : "+55 11 98888-7777",
      },
    },
  );
  expect(result.status).toBe("executado");
  const entry = await db
    .selectFrom("ai_action_undo_log")
    .select(["id", "entity_id as entityId"])
    .where("organization_id", "=", org.id)
    .executeTakeFirstOrThrow();
  const move = (to: keyof typeof owners) =>
    db
      .updateTable("people")
      .set({ owner_user_id: owners[to] })
      .where("id", "=", entry.entityId)
      .execute();
  return { org, viewer, companyId, entry, move };
}

type Scenario = Awaited<ReturnType<typeof scenario>>;

const contact = async (c: Scenario) =>
  JSON.stringify(
    (await getMigratorDb()
      .selectFrom("people")
      .select(["title", "phones"])
      .where("id", "=", c.entry.entityId)
      .executeTakeFirst()) ?? null,
  );
const dropContact = (c: Scenario) =>
  getMigratorDb().deleteFrom("people").where("id", "=", c.entry.entityId).execute();

const http = () => request(app.getHttpServer());
const undoStatus = async (id: string) => (await http().post(`/ai-actions/${id}/undo`)).status;

/** "sim"/"não" só se lista geral, filtro e presença do valor antigo concordarem. */
async function read(c: Scenario, field: Field, table = "people") {
  const all = await http().get("/ai-actions/undoable").expect(200);
  const one = await http()
    .get(`/ai-actions/undoable?entityTable=${table}&entityId=${c.entry.entityId}`)
    .expect(200);
  const listed = (all.body as { id: string }[]).some((r) => r.id === c.entry.id);
  const filtered = (one.body as { id: string }[]).map((r) => r.id);
  const leaks = table === "people" && (all.text + one.text).includes(OLD[field]);
  const sawOld = table !== "people" || leaks;
  if (listed && filtered.join() === c.entry.id && sawOld) return "sim";
  if (!listed && filtered.length === 0 && !leaks) return "não";
  return `misto(lista=${listed},filtro=${filtered.length},antigo=${leaks})`;
}

async function cell(row: Row, column: Column, field: Field) {
  const c = await scenario({
    approvedAs: row.approvedAs,
    manages: row.manages,
    field,
    owner: (
      {
        "sem responsável": "nobody",
        dele: "viewer",
        "da equipe": "teammate",
        "outra equipe": "stranger",
        apagado: "viewer",
      } as const
    )[column],
  });
  await setProfile(c.org, c.viewer, row.today);
  if (column === "apagado") await dropContact(c);
  acting = { org: c.org, user: c.viewer };
  const changed = await contact(c);
  const reading = await read(c, field);
  const status = await undoStatus(c.entry.id);
  const after = await contact(c);
  if (status !== 201) return `${reading}/${status}${after === changed ? "" : " MUDOU"}`;
  const restored =
    column === "apagado" || after.includes(OLD[field] === OLD.title ? OLD.title : OLD_PHONE);
  return `${reading}/${restored && (column === "apagado" || after !== changed) ? "sim" : "201 sem voltar"}`;
}

const rank = (value: string) =>
  (value.startsWith("sim") ? 2 : 0) + (value.endsWith("/sim") ? 1 : 0);

describe("quem alcança a ação da IA sobre contato: tabela pela rota", () => {
  it.each(ROWS)("linha $line", { timeout: 60_000 }, async (row) => {
    const got = { title: [] as string[], phone: [] as string[] };
    for (const field of ["title", "phone"] as const) {
      for (const column of COLUMNS) got[field].push(await cell(row, column, field));
      if (process.env.CELULAS) {
        appendFileSync(process.env.CELULAS, `${row.line};${field};${got[field].join(";")}\n`);
      }
    }
    expect(got).toEqual({ title: row.now, phone: row.now });
    row.now.forEach((value, i) => expect(rank(value)).toBeLessThanOrEqual(rank(row.d27[i]!)));
  });
});

describe("casos ao lado", () => {
  it("responsável trocado depois de aprovar: vale o de hoje", async () => {
    const c = await scenario({ approvedAs: "executivo-comercial", owner: "viewer" });
    acting = { org: c.org, user: c.viewer };
    expect(await read(c, "title")).toBe("sim");
    await c.move("stranger");
    expect(await read(c, "title")).toBe("não");
    expect(await undoStatus(c.entry.id)).toBe(404);
  });

  it("já desfeita: fora da lista; 409 para quem alcança, 404 para quem não alcança", async () => {
    const c = await scenario({ approvedAs: "gestor-comercial" });
    acting = { org: c.org, user: c.viewer };
    expect(await undoStatus(c.entry.id)).toBe(201);
    expect(await read(c, "title")).toBe("não");
    expect(await undoStatus(c.entry.id)).toBe(409);
    await setProfile(c.org, c.viewer, "executivo-comercial");
    expect(await undoStatus(c.entry.id)).toBe(404);
  });

  it("outra organização: 404", async () => {
    const c = await scenario({ approvedAs: "gestor-comercial" });
    const other = await scenario({ approvedAs: "gestor-comercial" });
    acting = { org: other.org, user: other.viewer };
    const rows = (await http().get("/ai-actions/undoable").expect(200)).body as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual([other.entry.id]);
    expect(await undoStatus(c.entry.id)).toBe(404);
  });

  it("ação automática, sem aprovador: ninguém entra por ter aprovado", async () => {
    const c = await scenario({ approvedAs: "gestor-comercial" });
    await getMigratorDb()
      .updateTable("ai_action_undo_log")
      .set({ performed_by_user_id: null })
      .where("id", "=", c.entry.id)
      .execute();
    acting = { org: c.org, user: c.viewer };
    expect(await read(c, "title")).toBe("não");
    expect(await undoStatus(c.entry.id)).toBe(404);
  });

  it("contato criado pela IA: segue o responsável de hoje", async () => {
    const c = await scenario({ approvedAs: "gestor-comercial", newSender: true });
    await setProfile(c.org, c.viewer, "executivo-comercial");
    acting = { org: c.org, user: c.viewer };
    const listed = async () =>
      (await http().get("/ai-actions/undoable").expect(200)).body as { id: string }[];
    expect((await listed()).map((r) => r.id)).toContain(c.entry.id);
    await c.move("stranger");
    expect(await listed()).toEqual([]);
    expect(await undoStatus(c.entry.id)).toBe(404);
    await c.move("viewer");
    expect(await undoStatus(c.entry.id)).toBe(201);
  });

  it.each([
    ["gestor-comercial", "sim", 201],
    ["pre-vendas", "sim", 201],
    ["executivo-comercial", "não", 404],
    ["proprio", "não", 404],
  ] as const)("objeção de conta alheia aprovada, hoje %s: %s", async (today, reading, status) => {
    const c = await scenario({ approvedAs: "gestor-comercial" });
    const db = getMigratorDb();
    const objection = await db
      .insertInto("account_objections")
      .values({
        organization_id: c.org.id,
        company_id: c.companyId,
        source_type: "manual",
        text: "preço",
        status: "aberta",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .updateTable("ai_action_undo_log")
      .set({
        entity_table: "account_objections",
        entity_id: objection.id,
        undo_payload: JSON.stringify({ objectionId: objection.id }),
      })
      .where("id", "=", c.entry.id)
      .execute();
    await setProfile(c.org, c.viewer, today);
    acting = { org: c.org, user: c.viewer };
    const moved = { ...c, entry: { id: c.entry.id, entityId: objection.id } };
    expect(await read(moved, "title", "account_objections")).toBe(reading);
    expect(await undoStatus(c.entry.id)).toBe(status);
  });
});
