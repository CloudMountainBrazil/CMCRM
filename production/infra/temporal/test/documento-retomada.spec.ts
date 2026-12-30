import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import {
  embedDocumentChunksActivity,
  extractAndChunkDocumentActivity,
  persistDocumentResultActivity,
  proposeOpportunityEnrichmentActivity,
} from "../src/activities.js";

/**
 * L6/F06: a leitura grava o texto no banco, e repetir (queda, segunda entrega do Temporal) não
 * duplica nem relê. Banco de teste real; a IA fica desligada.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
const root = mkdtempSync(path.join(tmpdir(), "cmcrm-leitura-"));
process.env.FILESYSTEM_STORAGE_ROOT = root;

let migrator: Kysely<Database>;
let app: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});
afterAll(async () => {
  for (const id of orgs) await migrator.deleteFrom("organizations").where("id", "=", id).execute();
  await migrator.destroy();
  await app.destroy();
  rmSync(root, { recursive: true, force: true });
});

async function organizacao(): Promise<string> {
  const id = randomUUID();
  await migrator
    .insertInto("organizations")
    .values({ id, name: "Teste de leitura", slug: `leitura-${id.slice(0, 8)}`, ai_enabled: false })
    .execute();
  orgs.push(id);
  return id;
}

async function documento(organizationId: string, fixture: string, bytes?: Buffer) {
  const data = readFileSync(path.join(here, "fixtures/leitor", fixture));
  const id = randomUUID();
  const storageKey = `documents/${id}`;
  const file = path.join(root, organizationId, storageKey);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes ?? data);
  const user = await migrator
    .insertInto("users")
    .values({
      organization_id: organizationId,
      email: `${id}@leitura.test`,
      name: "Leitor",
      role: "member",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await migrator
    .insertInto("documents")
    .values({
      id,
      organization_id: organizationId,
      file_name: fixture,
      storage_key: storageKey,
      declared_mime_type: "application/pdf",
      size_bytes: data.length,
      checksum_sha256: createHash("sha256").update(data).digest("hex"),
      status: "processando",
      dispatch_due_at: new Date().toISOString(),
      uploaded_by_user_id: user.id,
    })
    .execute();
  return { id, storageKey };
}

const trechos = (organizationId: string, documentId: string) =>
  withTenant(app, { organizationId }, (trx) =>
    trx
      .selectFrom("document_chunks")
      .select(["chunk_index", "text", "embedding"])
      .where("document_id", "=", documentId)
      .orderBy("chunk_index")
      .execute(),
  );

describe("leitura de documento com retomada", () => {
  it("duas entregas da mesma leitura, inclusive ao mesmo tempo, gravam o texto uma vez", async () => {
    const org = await organizacao();
    const doc = await documento(org, "edital.pdf");
    const input = { organizationId: org, storageKey: doc.storageKey };
    const [a, b] = await Promise.all([
      extractAndChunkDocumentActivity(input),
      extractAndChunkDocumentActivity(input),
    ]);
    const c = await extractAndChunkDocumentActivity(input);
    const linhas = await trechos(org, doc.id);
    expect(linhas).toHaveLength(a.numChunks);
    expect([b.numChunks, c.numChunks]).toEqual([a.numChunks, a.numChunks]);
    expect(c.numPages).toBe(2);
    expect(linhas.map((l) => l.text).join(" ")).toContain("1.284.650,40");
  });

  it("com a IA desligada o texto fica, sem índice, e o documento pode ser concluído", async () => {
    const org = await organizacao();
    const doc = await documento(org, "edital.pdf");
    await extractAndChunkDocumentActivity({ organizationId: org, storageKey: doc.storageKey });
    await expect(
      embedDocumentChunksActivity({ organizationId: org, documentId: doc.id }),
    ).rejects.toThrow();
    const linhas = await trechos(org, doc.id);
    expect(linhas.length).toBeGreaterThan(0);
    expect(linhas.every((l) => l.embedding === null)).toBe(true);
    await persistDocumentResultActivity({
      organizationId: org,
      documentId: doc.id,
      status: "processado",
      scanVerdict: "clean",
    });
    const row = await migrator
      .selectFrom("documents")
      .select(["status", "dispatch_due_at"])
      .where("id", "=", doc.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: "processado", dispatch_due_at: null });
  });

  it("outra organização não vê o texto; alterar o texto descarta o índice antigo", async () => {
    const org = await organizacao();
    const outra = await organizacao();
    const doc = await documento(org, "edital.pdf");
    await extractAndChunkDocumentActivity({ organizationId: org, storageKey: doc.storageKey });
    expect(await trechos(outra, doc.id)).toEqual([]);
    await withTenant(app, { organizationId: org }, async (trx) => {
      const vetor = `[${Array(1536).fill(0.1).join(",")}]`;
      await trx
        .updateTable("document_chunks")
        .set({ embedding: vetor })
        .where("document_id", "=", doc.id)
        .execute();
      await trx
        .updateTable("document_chunks")
        .set({ text: "[removido]" })
        .where("document_id", "=", doc.id)
        .execute();
    });
    expect((await trechos(org, doc.id)).every((l) => l.embedding === null)).toBe(true);
  });

  it("arquivo trocado no disco e arquivo com senha são recusas definitivas, sem texto", async () => {
    const org = await organizacao();
    for (const doc of [
      await documento(org, "edital.pdf", Buffer.from("outro conteúdo")),
      await documento(org, "com-senha.pdf"),
    ]) {
      await expect(
        extractAndChunkDocumentActivity({ organizationId: org, storageKey: doc.storageKey }),
      ).rejects.toMatchObject({ type: "ArquivoRecusado", nonRetryable: true });
      expect(await trechos(org, doc.id)).toEqual([]);
    }
  });
});

describe("R4-3-005: arquivo de reunião é lido e não vai para a IA", () => {
  it("não indexa nem propõe enriquecimento, mesmo com a IA ligada", async () => {
    const organizationId = await organizacao();
    await migrator
      .updateTable("organizations")
      .set({ ai_enabled: true, ai_monthly_budget_usd: "10" })
      .where("id", "=", organizationId)
      .execute();
    const { id, storageKey } = await documento(organizationId, "edital.pdf");
    const reuniao = await migrator
      .insertInto("meetings")
      .values({
        organization_id: organizationId,
        title: "Ata",
        kind: "interna",
        scheduled_at: new Date().toISOString(),
        company_id: null,
        opportunity_id: null,
        recording_storage_key: null,
        recording_declared_mime_type: null,
        transcript_text: null,
        transcript_provider: null,
        briefing_summary: null,
        processing_error: null,
        created_by_user_id: null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await migrator
      .updateTable("documents")
      .set({ meeting_id: reuniao.id })
      .where("id", "=", id)
      .execute();
    const lido = await extractAndChunkDocumentActivity({
      organizationId,
      storageKey,
    });
    expect(lido.numChunks).toBeGreaterThan(0);
    await expect(
      embedDocumentChunksActivity({
        organizationId,
        documentId: id,
      }),
    ).resolves.toEqual({ embeddedChunks: 0, totalCostUsd: 0 });
    await expect(
      proposeOpportunityEnrichmentActivity({
        organizationId,
        documentId: id,
      }),
    ).resolves.toEqual({ proposed: false, fields: [] });
  });
});
