import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import {
  copilotListCommunications,
  copilotListMeetings,
  copilotListOpportunities,
  copilotListTasks,
} from "../src/ai/copilot-scoped-tools.js";

/**
 * CMIaM F1 (18/11/2026) — o copiloto replica, em `infra/temporal`, o recorte dos serviços da API
 * (cópia deliberada, ver cabeçalho de `copilot-scoped-tools.ts`). Perfil `own` e usuário SEM
 * perfil veem só os registros próprios nos 4 ramos (oportunidades, tarefas, reuniões,
 * comunicações); perfil `legacy` e `org_admin` seguem vendo a organização inteira. Banco real de
 * teste (porta 5546), mesmo padrão de `expire-stuck-ai-runs.spec.ts`.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda de apps/api/test/setup.ts).",
  );
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
let orgId: string;

interface Owner {
  id: string;
  opportunity: string;
  task: string;
  meeting: string;
  communication: string;
}

const owners = new Map<string, Owner>();

async function createUser(
  email: string,
  role: "member" | "org_admin",
  profileId: string | null,
): Promise<string> {
  const row = await migratorDb
    .insertInto("users")
    .values({
      organization_id: orgId,
      email,
      name: email,
      role,
      permission_profile_id: profileId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

async function createProfile(slug: string, dataScope?: "legacy" | "own"): Promise<string> {
  const row = await migratorDb
    .insertInto("permission_profiles")
    .values({
      organization_id: orgId,
      slug,
      name: slug,
      job_role: null,
      capabilities: JSON.stringify(["business.write"]),
      is_system: false,
      ...(dataScope ? { data_scope: dataScope } : {}),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

async function seedOwner(ownerId: string, tag: string, pipelineId: string, stageId: string) {
  const company = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: `Empresa ${tag}` })
    .returning("id")
    .executeTakeFirstOrThrow();
  const opportunity = await migratorDb
    .insertInto("opportunities")
    .values({
      organization_id: orgId,
      name: `Oportunidade ${tag}`,
      company_id: company.id,
      pipeline_id: pipelineId,
      stage_id: stageId,
      value: "1000",
      owner_user_id: ownerId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const task = await migratorDb
    .insertInto("tasks")
    .values({
      organization_id: orgId,
      title: `Tarefa ${tag}`,
      assignee_user_id: ownerId,
      created_by_user_id: ownerId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const meeting = await migratorDb
    .insertInto("meetings")
    .values({
      organization_id: orgId,
      title: `Reunião ${tag}`,
      scheduled_at: new Date().toISOString(),
      created_by_user_id: ownerId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const communication = await migratorDb
    .insertInto("communications")
    .values({
      organization_id: orgId,
      contact_name: `Contato ${tag}`,
      assignee_user_id: ownerId,
      created_by_user_id: ownerId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  owners.set(ownerId, {
    id: ownerId,
    opportunity: opportunity.id,
    task: task.id,
    meeting: meeting.id,
    communication: communication.id,
  });
}

function idsOf(result: unknown): string[] {
  return Array.isArray(result) ? result.map((r: { id: string }) => r.id) : [];
}

async function seen(viewerId: string) {
  return {
    opportunity: idsOf(await copilotListOpportunities(appDb, orgId, viewerId, {})),
    task: idsOf(await copilotListTasks(appDb, orgId, viewerId, {})),
    meeting: idsOf(await copilotListMeetings(appDb, orgId, viewerId, {})),
    communication: idsOf(await copilotListCommunications(appDb, orgId, viewerId, {})),
  };
}

function expectOnly(result: Awaited<ReturnType<typeof seen>>, ownerIds: string[]): void {
  const actual: Record<string, string[]> = {};
  const expected: Record<string, string[]> = {};
  for (const key of ["opportunity", "task", "meeting", "communication"] as const) {
    actual[key] = result[key].slice().sort();
    expected[key] = ownerIds.map((o) => owners.get(o)![key]).sort();
  }
  const resumo = (o: Record<string, string[]>) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.length]));
  expect(resumo(actual), "linhas vistas por ramo").toEqual(resumo(expected));
  expect(actual).toEqual(expected);
}

let own: string;
let semPerfil: string;
let outro: string;
let legacy: string;
let admin: string;

beforeAll(async () => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  orgId = randomUUID();
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: "copilot data_scope (teste CMIaM)", slug: `copilot-ds-${orgId.slice(0, 8)}` })
    .execute();
  const pipeline = await migratorDb
    .insertInto("pipelines")
    .values({ organization_id: orgId, name: "Pipeline de teste", is_default: true })
    .returning("id")
    .executeTakeFirstOrThrow();
  const stage = await migratorDb
    .insertInto("stages")
    .values({
      organization_id: orgId,
      pipeline_id: pipeline.id,
      key: "negociacao",
      name: "Negociação",
      stage_order: 1,
      type: "aberta",
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  own = await createUser("own@copilot.test", "member", await createProfile("perfil-novo"));
  semPerfil = await createUser("sem-perfil@copilot.test", "member", null);
  outro = await createUser("outro@copilot.test", "member", await createProfile("perfil-novo-2"));
  legacy = await createUser(
    "legacy@copilot.test",
    "member",
    await createProfile("custom-antigo", "legacy"),
  );
  admin = await createUser("admin@copilot.test", "org_admin", null);
  for (const [id, tag] of [
    [own, "own"],
    [semPerfil, "sem"],
    [outro, "outro"],
  ] as const) {
    await seedOwner(id, tag, pipeline.id, stage.id);
  }
}, 30000);

afterAll(async () => {
  if (orgId) await migratorDb.deleteFrom("organizations").where("id", "=", orgId).execute();
  await appDb.destroy();
  await migratorDb.destroy();
});

describe("copiloto: data_scope nos 4 ramos de copilot-scoped-tools", () => {
  it("perfil novo (own, default do banco) vê só os próprios registros", async () => {
    expectOnly(await seen(own), [own]);
  });

  it("usuário sem perfil é tratado como own", async () => {
    expectOnly(await seen(semPerfil), [semPerfil]);
  });

  it("perfil personalizado legacy vê a organização inteira (controle)", async () => {
    expectOnly(await seen(legacy), [own, semPerfil, outro]);
  });

  it("org_admin vê a organização inteira (controle)", async () => {
    expectOnly(await seen(admin), [own, semPerfil, outro]);
  });
});

describe("R5-02: o copiloto segue a carteira atual, a mesma regra da API", () => {
  it("conta transferida: quem perdeu deixa de ver tarefa, reunião e conversa; o novo vê", async () => {
    const antigo = await createUser("antigo@copilot.test", "member", await createProfile("executivo-comercial"));
    const novo = await createUser(
      "novo@copilot.test",
      "member",
      (await migratorDb.selectFrom("permission_profiles").select("id").where("organization_id", "=", orgId).where("slug", "=", "executivo-comercial").executeTakeFirstOrThrow()).id,
    );
    const company = await migratorDb
      .insertInto("companies")
      .values({ organization_id: orgId, name: "Conta que muda", owner_user_id: antigo })
      .returning("id")
      .executeTakeFirstOrThrow();
    const base = { organization_id: orgId, company_id: company.id };
    const task = await migratorDb.insertInto("tasks").values({ ...base, title: "t", assignee_user_id: antigo, created_by_user_id: antigo }).returning("id").executeTakeFirstOrThrow();
    const meeting = await migratorDb.insertInto("meetings").values({ ...base, title: "r", scheduled_at: new Date().toISOString(), created_by_user_id: antigo }).returning("id").executeTakeFirstOrThrow();
    const conversa = await migratorDb.insertInto("communications").values({ ...base, contact_name: "c", assignee_user_id: antigo, created_by_user_id: antigo }).returning("id").executeTakeFirstOrThrow();
    const de = async (u: string) => {
      const v = await seen(u);
      return [v.task.includes(task.id), v.meeting.includes(meeting.id), v.communication.includes(conversa.id)];
    };
    expect(await de(antigo)).toEqual([true, true, true]);
    await migratorDb.updateTable("companies").set({ owner_user_id: novo }).where("id", "=", company.id).execute();
    expect(await de(antigo)).toEqual([false, false, false]);
    expect(await de(novo)).toEqual([true, true, true]);
  });
});
