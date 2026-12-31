import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool } from "db";
import { embedDocumentChunksActivity } from "../src/activities.js";
import { reconciliarDemanda } from "../src/presales/delivery.js";

const lotes: number[] = [];
let falharNoLote = 0;
let durante: (() => Promise<unknown>) | null = null;

vi.mock("ai-gateway", async (original) => ({
  ...(await original<typeof import("ai-gateway")>()),
  gerarEmbeddingsViaGateway: vi.fn(async (_o: unknown, p: { texts: string[] }) => {
    lotes.push(p.texts.length);
    if (lotes.length === falharNoLote) throw new Error("provedor caiu");
    return {
      ok: true,
      dados: { vectors: p.texts.map(() => Array(1536).fill(0.1)), inputTokens: p.texts.length },
      custoCobradoUsd: 0.001,
    };
  }),
}));
vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolvePairKey: vi.fn(async () => "chave-de-teste"),
}));
vi.mock("../src/presales/port-client.js", async (original) => ({
  ...(await original<typeof import("../src/presales/port-client.js")>()),
  lerDemanda: vi.fn(async () => {
    await durante?.();
    return { status: 200, corpo: { status: "queued" }, bruto: "" };
  }),
}));

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.CMSAAS_INSTALLATION_API_KEY ??= "chave-de-teste";
process.env.CMSAAS_BASE_URL ??= "http://127.0.0.1:9";
const db = createDb(createPool(process.env.APP_DATABASE_URL!, 3));
const migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
const org = randomUUID();

beforeAll(async () => {
  await migrator
    .insertInto("organizations")
    .values({
      id: org,
      name: "revb (teste)",
      slug: `revb-${org.slice(0, 8)}`,
      ai_enabled: true,
      ai_monthly_budget_usd: "10",
    })
    .execute();
});
afterAll(async () => {
  await migrator.deleteFrom("organizations").where("id", "=", org).execute();
  await db.destroy();
  await migrator.destroy();
});

describe("REV-B no worker", () => {
  it("B1: lote que falha não faz pagar de novo os anteriores", async () => {
    const id = randomUUID();
    await migrator
      .insertInto("documents")
      .values({
        id,
        organization_id: org,
        file_name: "grande.txt",
        storage_key: `documents/${id}`,
        declared_mime_type: "text/plain",
        size_bytes: 1,
        checksum_sha256: "a".repeat(64),
        status: "processando",
      } as never)
      .execute();
    await migrator
      .insertInto("document_chunks")
      .values(
        Array.from({ length: 700 }, (_, i) => ({
          organization_id: org,
          document_id: id,
          chunk_index: i,
          text: `trecho ${i}`,
          page: 1,
          start_offset: i,
          end_offset: i + 1,
        })),
      )
      .execute();
    const input = { organizationId: org, documentId: id };
    falharNoLote = 2;
    await expect(embedDocumentChunksActivity(input)).rejects.toThrow("provedor caiu");
    falharNoLote = 0;
    await expect(embedDocumentChunksActivity(input)).resolves.toMatchObject({
      embeddedChunks: 700,
    });
    expect(lotes).toEqual([500, 200, 200]);
  });

  it("evento que chega com a reconciliação no ar não é sobrescrito pela leitura atrasada", async () => {
    const { id: empresa } = await migrator
      .insertInto("companies")
      .values({ organization_id: org, name: "Empresa" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { id: funil } = await migrator
      .insertInto("pipelines")
      .values({ organization_id: org, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { id: etapa } = await migrator
      .insertInto("stages")
      .values({
        organization_id: org,
        pipeline_id: funil,
        key: "n",
        name: "N",
        stage_order: 1,
        type: "aberta",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { id: opp } = await migrator
      .insertInto("opportunities")
      .values({
        organization_id: org,
        name: "Opp",
        company_id: empresa,
        pipeline_id: funil,
        stage_id: etapa,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const demandId = randomUUID();
    await migrator
      .insertInto("presales_demands")
      .values({
        id: demandId,
        organization_id: org,
        opportunity_id: opp,
        company_id: empresa,
        demand_ref: `dem-${demandId}`,
        sequence: 1,
        idempotency_key: `idem-${demandId}`,
        sent_at: new Date().toISOString(),
        envelope: "{}",
        sheet: "{}",
      } as never)
      .execute();
    const lido = () =>
      migrator
        .selectFrom("presales_demands")
        .select("remote_status")
        .where("id", "=", demandId)
        .executeTakeFirstOrThrow();
    durante = () =>
      migrator
        .updateTable("presales_demands")
        .set({ remote_status: "completed", remote_state_at: new Date().toISOString() } as never)
        .where("id", "=", demandId)
        .execute();
    await reconciliarDemanda(db, { organizationId: org, demandId });
    expect((await lido()).remote_status).toBe("completed");
    durante = null;
    await reconciliarDemanda(db, { organizationId: org, demandId });
    expect((await lido()).remote_status).toBe("queued");
  });
});
