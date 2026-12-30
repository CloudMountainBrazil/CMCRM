import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, criarTrabalhoDeTexto, rodarTrabalhoDeTexto, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { extractAndChunkDocumentActivity, persistDocumentResultActivity } from "../src/activities.js";
import { executeReadTool, type RunAiAgentInput } from "../src/ai/agent-runtime.js";

/**
 * Esquecimento de ponta a ponta sobre o texto extraído: o arquivo é lido pelo leitor real, o texto
 * gravado passa pelo trabalho de eliminação (o mesmo do pedido do titular) e a busca da IA não
 * devolve mais o nome nem o e-mail.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
const root = mkdtempSync(path.join(tmpdir(), "cmcrm-esquece-texto-"));
process.env.FILESYSTEM_STORAGE_ROOT = root;

const NOME = "Quitéria Albuquerque Fictícia";
const EMAIL = "quiteria@esquece.test";

let migrator: Kysely<Database>;
let app: Kysely<Database>;
const organizationId = randomUUID();

beforeAll(() => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});
afterAll(async () => {
  await migrator.deleteFrom("organizations").where("id", "=", organizationId).execute();
  await migrator.destroy();
  await app.destroy();
  rmSync(root, { recursive: true, force: true });
});

describe("esquecimento sobre o texto extraído de arquivo", () => {
  it("o nome sai dos trechos e da busca; o resto do texto fica", async () => {
    await migrator
      .insertInto("organizations")
      .values({ id: organizationId, name: "Esquece texto", slug: `esq-${organizationId.slice(0, 8)}`, ai_enabled: false })
      .execute();
    const user = await migrator
      .insertInto("users")
      .values({ organization_id: organizationId, email: "adm@esquece.test", name: "Adm", role: "org_admin" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const company = await migrator
      .insertInto("companies")
      .values({ organization_id: organizationId, name: "Companhia do Teste" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const data = Buffer.from(`Prazo de entrega: 45 dias.\nResponsável: ${NOME}, contato ${EMAIL}.\n`);
    const id = randomUUID();
    const storageKey = `documents/${id}`;
    mkdirSync(path.join(root, organizationId, "documents"), { recursive: true });
    writeFileSync(path.join(root, organizationId, storageKey), data);
    await migrator
      .insertInto("documents")
      .values({
        id,
        organization_id: organizationId,
        company_id: company.id,
        file_name: "ata.txt",
        storage_key: storageKey,
        declared_mime_type: "text/plain",
        size_bytes: data.length,
        checksum_sha256: createHash("sha256").update(data).digest("hex"),
        status: "processando",
        uploaded_by_user_id: user.id,
      })
      .execute();

    await extractAndChunkDocumentActivity({ organizationId, storageKey });
    await persistDocumentResultActivity({ organizationId, documentId: id, status: "processado", scanVerdict: "clean" });

    const busca = async () =>
      JSON.stringify(
        await executeReadTool(
          app,
          { organizationId, targetType: "company", targetId: company.id } as RunAiAgentInput,
          user.id,
          "search_company_documents",
          { query: "" },
        ),
      );
    expect(await busca()).toContain("Quitéria");

    const jobId = await withTenant(app, { organizationId }, (trx) =>
      criarTrabalhoDeTexto(trx, organizationId, {
        kind: "pessoa",
        subjectId: randomUUID(),
        actorUserId: user.id,
        ids: { names: [NOME], emails: [EMAIL] },
      }),
    );
    const trabalho = await rodarTrabalhoDeTexto(app, organizationId, jobId);
    expect(trabalho?.status).toBe("concluido");

    const depois = await busca();
    expect(depois).not.toContain("Quitéria");
    expect(depois).not.toContain(EMAIL);
    expect(depois).toContain("Prazo de entrega: 45 dias.");

    // Retomada do processamento não pode reler o arquivo e trazer o nome de volta.
    await extractAndChunkDocumentActivity({ organizationId, storageKey });
    expect(await busca()).not.toContain("Quitéria");
  });
});
