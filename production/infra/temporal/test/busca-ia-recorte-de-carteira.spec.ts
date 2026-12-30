import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { executeReadTool, type RunAiAgentInput } from "../src/ai/agent-runtime.js";

/** R5-02: toda consulta da IA por empresa só devolve o que quem pediu vê; sem pessoa, nada. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

const FERRAMENTAS = [
  "list_company_meetings",
  "list_company_tasks",
  "list_company_proposals",
  "list_company_opportunities",
  "list_recent_communications",
  "get_latest_inbound_message",
  "query_top_accounts",
];

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
let orgId: string;
let companyId: string;
let dono: string;
let colega: string;
let admin: string;
let oportunidadeDoColega: string;

const usar = (tool: string, actorId: string | null) =>
  executeReadTool(
    appDb,
    { organizationId: orgId, targetType: "company", targetId: companyId } as RunAiAgentInput,
    actorId,
    tool,
  ).then((r) => JSON.stringify(r));

beforeAll(async () => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  orgId = randomUUID();
  const organization_id = orgId;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: "recorte IA (teste)", slug: `l9-ia-${orgId.slice(0, 8)}` })
    .execute();
  const perfil = await migratorDb
    .insertInto("permission_profiles")
    .values({ organization_id, slug: "executivo-comercial", name: "Executivo", job_role: null, capabilities: JSON.stringify(["business.write"]), is_system: false, data_scope: "own" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const usuario = async (email: string, role: "member" | "org_admin", perfilId: string | null) =>
    (await migratorDb.insertInto("users").values({ organization_id, email, name: email, role, permission_profile_id: perfilId }).returning("id").executeTakeFirstOrThrow()).id;
  dono = await usuario("dono@l9.test", "member", perfil.id);
  colega = await usuario("colega@l9.test", "member", perfil.id);
  admin = await usuario("admin@l9.test", "org_admin", null);
  const pipeline = await migratorDb.insertInto("pipelines").values({ organization_id, name: "Funil", is_default: true }).returning("id").executeTakeFirstOrThrow();
  const stage = await migratorDb.insertInto("stages").values({ organization_id, pipeline_id: pipeline.id, key: "negociacao", name: "Negociação", stage_order: 1, type: "aberta" }).returning("id").executeTakeFirstOrThrow();
  companyId = (await migratorDb.insertInto("companies").values({ organization_id, name: "Empresa L9", owner_user_id: dono }).returning("id").executeTakeFirstOrThrow()).id;

  for (const [quem, marca] of [[dono, "MEU"], [colega, "ALHEIO"]] as const) {
    const opp = await migratorDb.insertInto("opportunities").values({ organization_id, name: `Negocio ${marca}`, company_id: companyId, pipeline_id: pipeline.id, stage_id: stage.id, value: "1", owner_user_id: quem }).returning("id").executeTakeFirstOrThrow();
    if (quem === colega) {
      oportunidadeDoColega = opp.id;
      await migratorDb.insertInto("activities").values({ organization_id, opportunity_id: opp.id, kind: "nota", subject: "Atividade ALHEIO", occurred_at: new Date(), created_by_user_id: quem }).execute();
      await migratorDb.insertInto("meetings").values({ organization_id, opportunity_id: opp.id, title: "Visita ALHEIO", scheduled_at: new Date(), created_by_user_id: quem }).execute();
    }
    await migratorDb.insertInto("proposals").values({ organization_id, opportunity_id: opp.id, version: 1, total_value: "1", created_by_user_id: quem }).execute();
    await migratorDb.insertInto("meetings").values({ organization_id, company_id: companyId, title: `Reuniao ${marca}`, scheduled_at: new Date(), created_by_user_id: quem }).execute();
    await migratorDb.insertInto("tasks").values({ organization_id, company_id: companyId, title: `Tarefa ${marca}`, assignee_user_id: quem, created_by_user_id: quem, due_at: new Date() }).execute();
    const conversa = await migratorDb.insertInto("communications").values({ organization_id, company_id: companyId, channel: "email", contact_email: "c@l9.test", assignee_user_id: quem, last_message_preview: `Previa ${marca}`, last_message_at: new Date(marca === "ALHEIO" ? Date.now() : Date.now() - 60_000) }).returning("id").executeTakeFirstOrThrow();
    await migratorDb.insertInto("communication_messages").values({ organization_id, communication_id: conversa.id, direction: "inbound", body: `Corpo ${marca}` }).execute();
  }
}, 30_000);

afterAll(async () => {
  if (orgId) await migratorDb.deleteFrom("organizations").where("id", "=", orgId).execute();
  await appDb.destroy();
  await migratorDb.destroy();
});

describe("consultas da IA por empresa: recorte de carteira", () => {
  it.each(FERRAMENTAS.filter((f) => f !== "query_top_accounts"))("%s: traz o meu, não o do colega", async (tool) => {
    const r = await usar(tool, dono);
    expect(r).toContain(tool === "list_company_proposals" ? "Negocio MEU" : "MEU");
    expect(r).not.toContain("ALHEIO");
  });

  it("ranking de contas soma só os negócios que a pessoa vê", async () => {
    expect(await usar("query_top_accounts", dono)).toContain('"openCount":1');
    expect(await usar("query_top_accounts", admin)).toContain('"openCount":2');
  });

  it.each(FERRAMENTAS)("%s: sem pessoa identificada não devolve registro", async (tool) => {
    const r = await usar(tool, null);
    expect(r).not.toMatch(/MEU|ALHEIO|Empresa L9/);
  });

  it.each(["list_recent_meetings", "list_opportunity_activities"])("%s (pela oportunidade): só o do responsável", async (tool) => {
    const naDoColega = await executeReadTool(
      appDb,
      { organizationId: orgId, targetType: "opportunity", targetId: oportunidadeDoColega } as RunAiAgentInput,
      dono,
      tool,
    );
    expect(JSON.stringify(naDoColega)).not.toContain("ALHEIO");
  });

  it("colega vê o dele", async () => {
    expect(await usar("list_company_tasks", colega)).toContain("Tarefa ALHEIO");
  });
});
