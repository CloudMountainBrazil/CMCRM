import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { copilotListOpportunities, copilotSearchOpportunityDocuments } from "../src/ai/copilot-scoped-tools.js";

/**
 * CRM-VIDEO1 D1 — o Executivo dono de uma oportunidade recém-criada, com o edital anexado,
 * TEM de achá-la pelo NOME DA OPORTUNIDADE (não só pelo da empresa) e ler o edital; o recorte de
 * visibilidade segue intacto (outro Executivo não vê nem a oportunidade nem o documento).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
let orgId: string;
let diego: string;
let camila: string;
let oppEdital: string;

async function createUser(email: string, profileId: string): Promise<string> {
  const row = await migratorDb
    .insertInto("users")
    .values({ organization_id: orgId, email, name: email, role: "member", permission_profile_id: profileId })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

beforeAll(async () => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  orgId = randomUUID();
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: "copilot edital (teste VIDEO1)", slug: `copilot-v1-${orgId.slice(0, 8)}` })
    .execute();
  const profile = await migratorDb
    .insertInto("permission_profiles")
    .values({
      organization_id: orgId,
      slug: "executivo-comercial",
      name: "Executivo Comercial",
      job_role: null,
      capabilities: JSON.stringify(["business.write"]),
      is_system: false,
      data_scope: "own",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  diego = await createUser("diego@video1.test", profile.id);
  camila = await createUser("camila@video1.test", profile.id);
  const pipeline = await migratorDb
    .insertInto("pipelines")
    .values({ organization_id: orgId, name: "Funil", is_default: true })
    .returning("id")
    .executeTakeFirstOrThrow();
  const stage = await migratorDb
    .insertInto("stages")
    .values({ organization_id: orgId, pipeline_id: pipeline.id, key: "negociacao", name: "Negociação", stage_order: 1, type: "aberta" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const company = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: "Petróleo Brasileiro S.A." })
    .returning("id")
    .executeTakeFirstOrThrow();
  const mkOpp = async (name: string, owner: string) =>
    (
      await migratorDb
        .insertInto("opportunities")
        .values({ organization_id: orgId, name, company_id: company.id, pipeline_id: pipeline.id, stage_id: stage.id, value: "1000", owner_user_id: owner })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  oppEdital = await mkOpp("Centro Integrado de Operações", diego);
  await mkOpp("Renovação de licenças", diego);
  await mkOpp("Oportunidade da Camila", camila);
  const doc = await migratorDb
    .insertInto("documents")
    .values({
      organization_id: orgId,
      company_id: null,
      opportunity_id: oppEdital,
      file_name: "edital-cio.pdf",
      uploaded_by_user_id: diego,
      storage_key: `t/${orgId}/edital.pdf`,
      declared_mime_type: "application/pdf",
      size_bytes: "100",
      status: "processado",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await migratorDb
    .insertInto("document_chunks")
    .values({
      organization_id: orgId,
      document_id: doc.id,
      chunk_index: 0,
      page: 1,
      start_offset: 0,
      end_offset: 80,
      text: "O prazo de entrega das propostas do certame é de 30 dias corridos.",
      embedding_model: "teste",
      embedding: `[${new Array(1536).fill(0).join(",")}]`,
    })
    .execute();
}, 30000);

afterAll(async () => {
  if (orgId) await migratorDb.deleteFrom("organizations").where("id", "=", orgId).execute();
  await appDb.destroy();
  await migratorDb.destroy();
});

describe("copiloto: oportunidade recém-criada do próprio usuário com edital anexado", () => {
  it("o dono acha a oportunidade pelo nome dela (e só ela)", async () => {
    const r = (await copilotListOpportunities(appDb, orgId, diego, { opportunityName: "centro integrado de operacoes" })) as { id: string }[];
    expect(r.map((x) => x.id)).toEqual([oppEdital]);
  });

  it("o dono lê o edital anexado", async () => {
    const r = (await copilotSearchOpportunityDocuments(appDb, orgId, diego, { opportunityName: "Centro Integrado", query: "prazo" })) as { fileName: string; excerpt: string }[];
    expect(r[0].fileName).toBe("edital-cio.pdf");
    expect(r[0].excerpt).toContain("30 dias");
  });

  it("outro Executivo não vê a oportunidade nem o edital (escopo intacto)", async () => {
    const lista = (await copilotListOpportunities(appDb, orgId, camila, { opportunityName: "Centro Integrado" })) as { note?: string };
    expect(lista.note).toBeDefined();
    const docs = (await copilotSearchOpportunityDocuments(appDb, orgId, camila, { opportunityName: "Centro Integrado", query: "prazo" })) as { note?: string };
    expect(docs.note).toContain("escopo de visibilidade");
  });
});
