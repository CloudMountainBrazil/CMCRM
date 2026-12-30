import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { executeReadTool, type RunAiAgentInput } from "../src/ai/agent-runtime.js";
import { copilotSearchOpportunityDocuments } from "../src/ai/copilot-scoped-tools.js";

/** R5-02: a busca da IA não entrega trecho, nome nem contagem de arquivo fora do recorte de quem pede. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
let orgId: string;
let companyId: string;
let dono: string;
let colega: string;
let admin: string;
let opp: string;

async function usuario(email: string, role: "member" | "org_admin", profileId: string | null) {
  const row = await migratorDb
    .insertInto("users")
    .values({ organization_id: orgId, email, name: email, role, permission_profile_id: profileId })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

async function arquivo(autor: string, nome: string, texto: string, rascunho?: string) {
  const doc = await migratorDb
    .insertInto("documents")
    .values({
      organization_id: orgId,
      company_id: rascunho ? null : companyId,
      opportunity_id: rascunho ? null : opp,
      draft_state: rascunho ?? null,
      uploaded_by_user_id: autor,
      file_name: nome,
      storage_key: `t/${orgId}/${nome}`,
      declared_mime_type: "application/pdf",
      size_bytes: "100",
      status: "processado",
      scan_verdict: "clean",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await migratorDb
    .insertInto("document_chunks")
    .values({ organization_id: orgId, document_id: doc.id, chunk_index: 0, page: 1, start_offset: 0, end_offset: 40, text: texto })
    .execute();
}

const busca = (actorId: string | null) =>
  executeReadTool(
    appDb,
    { organizationId: orgId, targetType: "company", targetId: companyId } as RunAiAgentInput,
    actorId,
    "search_company_documents",
    { query: "prazo" },
  );

beforeAll(async () => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  orgId = randomUUID();
  await migratorDb.insertInto("organizations").values({ id: orgId, name: "busca recorte (teste L7)", slug: `l7-busca-${orgId.slice(0, 8)}` }).execute();
  const perfil = await migratorDb
    .insertInto("permission_profiles")
    .values({ organization_id: orgId, slug: "executivo-comercial", name: "Executivo", job_role: null, capabilities: JSON.stringify(["business.write"]), is_system: false, data_scope: "own" })
    .returning("id")
    .executeTakeFirstOrThrow();
  dono = await usuario("dono@l7.test", "member", perfil.id);
  colega = await usuario("colega@l7.test", "member", perfil.id);
  admin = await usuario("admin@l7.test", "org_admin", null);
  const pipeline = await migratorDb.insertInto("pipelines").values({ organization_id: orgId, name: "Funil", is_default: true }).returning("id").executeTakeFirstOrThrow();
  const stage = await migratorDb
    .insertInto("stages")
    .values({ organization_id: orgId, pipeline_id: pipeline.id, key: "negociacao", name: "Negociação", stage_order: 1, type: "aberta" })
    .returning("id")
    .executeTakeFirstOrThrow();
  companyId = (await migratorDb.insertInto("companies").values({ organization_id: orgId, name: "Empresa L7", owner_user_id: dono }).returning("id").executeTakeFirstOrThrow()).id;
  opp = (
    await migratorDb
      .insertInto("opportunities")
      .values({ organization_id: orgId, name: "Certame L7", company_id: companyId, pipeline_id: pipeline.id, stage_id: stage.id, value: "1", owner_user_id: dono })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
  await arquivo(dono, "meu.pdf", "prazo do meu arquivo");
  await arquivo(colega, "do-colega.pdf", "prazo secreto do colega");
  await arquivo(dono, "rascunho.pdf", "prazo do rascunho", "revisao");
}, 30_000);

afterAll(async () => {
  if (orgId) await migratorDb.deleteFrom("organizations").where("id", "=", orgId).execute();
  await appDb.destroy();
  await migratorDb.destroy();
});

describe("busca da IA por empresa e por oportunidade", () => {
  it("empresa: não traz trecho nem nome do arquivo de um colega", async () => {
    const r = JSON.stringify(await busca(dono));
    expect(r).toContain("meu.pdf");
    expect(r).not.toContain("do-colega.pdf");
    expect(r).not.toContain("secreto");
  });

  it("empresa: sem pessoa identificada não lê arquivo nenhum", async () => {
    const r = JSON.stringify(await busca(null));
    expect(r).not.toContain("prazo");
    expect(r).not.toContain(".pdf");
  });

  it("trecho de leitura com baixa confiança chega marcado", async () => {
    expect(JSON.stringify(await busca(dono))).not.toContain("aviso");
    await migratorDb
      .updateTable("documents")
      .set({ error_message: "Leitura com baixa confiança: o texto pode estar errado." })
      .where("organization_id", "=", orgId)
      .where("file_name", "=", "meu.pdf")
      .execute();
    expect(JSON.stringify(await busca(dono))).toContain('"aviso"');
  });

  it("oportunidade: o copiloto não traz o arquivo do colega", async () => {
    const r = JSON.stringify(await copilotSearchOpportunityDocuments(appDb, orgId, dono, { opportunityName: "Certame", query: "prazo" }));
    expect(r).toContain("meu.pdf");
    expect(r).not.toContain("do-colega.pdf");
  });

  it("rascunho não confirmado fica fora até para o administrador", async () => {
    await migratorDb.updateTable("documents").set({ draft_state: "revisao", opportunity_id: null, company_id: null }).where("organization_id", "=", orgId).where("file_name", "=", "rascunho.pdf").execute();
    const r = JSON.stringify(await busca(admin));
    expect(r).toContain("do-colega.pdf");
    expect(r).not.toContain("rascunho.pdf");
  });
});
