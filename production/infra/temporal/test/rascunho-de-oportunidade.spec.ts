import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";

/** F07: a IA (aqui um SUBSTITUTO do CMSaaS) só preenche o rascunho, com trecho que o sustente. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.CMSAAS_INSTALLATION_API_KEY = "chave-cmsaas-de-teste";
process.env.CMSAAS_BASE_URL = "https://cmsaas.teste.invalid";

const ia = vi.fn();
vi.mock("ai-gateway", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai-gateway")>()),
  gerarTextoViaGateway: (...a: unknown[]) => ia(...a),
}));
const { proposeOpportunityDraftActivity } = await import("../src/activities.js");

let migrator: Kysely<Database>;
const orgs: string[] = [];
const TEXTO =
  "Objeto: gestão comercial. Valor total estimado: R$ 1.284.650,40. Prazo limite da proposta 14/01/2027. Fornecedor atual CNPJ 11.111.111/0001-11.";

beforeAll(() => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});
afterAll(async () => {
  for (const id of orgs) await migrator.deleteFrom("organizations").where("id", "=", id).execute();
  await migrator.destroy();
});

async function rascunho(aiEnabled: boolean, draftState: string | null = "analisando") {
  const organizationId = randomUUID();
  orgs.push(organizationId);
  await migrator
    .insertInto("organizations")
    .values({ id: organizationId, name: "Rascunho", slug: `rasc-${organizationId.slice(0, 8)}`, ai_enabled: aiEnabled })
    .execute();
  const user = await migrator
    .insertInto("users")
    .values({ organization_id: organizationId, email: `${organizationId}@r.test`, name: "Autor", role: "member" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const doc = await migrator
    .insertInto("documents")
    .values({
      organization_id: organizationId,
      file_name: "edital.pdf",
      storage_key: `documents/${randomUUID()}`,
      declared_mime_type: "application/pdf",
      size_bytes: 10,
      status: "processando",
      draft_state: draftState,
      uploaded_by_user_id: user.id,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await migrator
    .insertInto("document_chunks")
    .values({ organization_id: organizationId, document_id: doc.id, chunk_index: 0, page: 3, start_offset: 0, end_offset: TEXTO.length, text: TEXTO })
    .execute();
  const ler = () =>
    migrator.selectFrom("documents").select(["draft_state", "draft_fields"]).where("id", "=", doc.id).executeTakeFirstOrThrow();
  return { organizationId, documentId: doc.id, ler };
}

describe("rascunho de oportunidade por arquivo", () => {
  it("IA desligada: nenhuma chamada, segue manual", async () => {
    ia.mockReset();
    const r = await rascunho(false);
    const { note } = await proposeOpportunityDraftActivity(r);
    expect(ia).not.toHaveBeenCalled();
    expect(note).toBe("A IA não analisou o arquivo e não sugeriu valores.");
    expect((await r.ler()).draft_state).toBe("manual");
  });

  it("documento que não é rascunho não chama a IA", async () => {
    ia.mockReset();
    const r = await rascunho(true, null);
    expect(await proposeOpportunityDraftActivity(r)).toEqual({ note: null });
    expect(ia).not.toHaveBeenCalled();
  });

  it("só entra o que o texto sustenta, com a página; nada é criado", async () => {
    ia.mockReset();
    ia.mockResolvedValue({
      ok: true,
      custoCobradoUsd: 0,
      dados: {
        inputTokens: 1,
        outputTokens: 1,
        text: JSON.stringify({
          value: 1284650.4,
          deadline: "2027-01-14",
          cnpj: "11111111000111",
          name: "Gestão comercial",
          companyName: "Órgão inventado",
          evidence: {
            value: "Valor total estimado: R$ 1.284.650,40",
            deadline: "Prazo limite da proposta 14/01/2027",
            cnpj: "Fornecedor atual CNPJ 11.111.111/0001-11",
            name: "Objeto: gestão comercial",
            companyName: "trecho que não existe no arquivo",
          },
        }),
      },
    });
    const r = await rascunho(true);
    await proposeOpportunityDraftActivity(r);
    const doc = await r.ler();
    expect(doc.draft_state).toBe("revisao");
    const fields = doc.draft_fields as Record<string, unknown> & { locations: Record<string, string> };
    expect(fields).toMatchObject({ value: 1284650.4, deadline: "2027-01-14", name: "Gestão comercial" });
    expect(fields).not.toHaveProperty("cnpj"); // é do fornecedor
    expect(fields).not.toHaveProperty("companyName"); // sem trecho
    expect(fields.locations.value).toBe("Página 3");
    const criadas = await migrator.selectFrom("opportunities").select("id").where("organization_id", "=", r.organizationId).execute();
    expect(criadas).toEqual([]);
  });
});
