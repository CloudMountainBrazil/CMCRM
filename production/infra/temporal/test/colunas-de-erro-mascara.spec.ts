import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import {
  finishAiRunOnWorkflowFailureActivity,
  persistDocumentResultActivity,
  persistMeetingResultActivity,
} from "../src/activities.js";

/** As colunas de erro que o worker grava não carregam credencial em claro (22/12/2026). */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

const SEGREDO = "SEG-COLUNA-7777";
const ERRO = `falha em https://par.exemplo/x?token=${SEGREDO} com x-pair-key: ${SEGREDO}`;

let db: Kysely<Database>;
const orgId = randomUUID();

beforeAll(async () => {
  db = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  await db
    .insertInto("organizations")
    .values({ id: orgId, name: "máscara (teste)", slug: `mascara-${orgId.slice(0, 8)}` })
    .execute();
});

afterAll(async () => {
  await db.destroy();
});

function conferir(valor: string | null) {
  expect(valor).toContain("falha em");
  expect(valor).not.toContain(SEGREDO);
}

describe("colunas de erro do worker", () => {
  it("ai_runs.error_message", async () => {
    const { id } = await db
      .insertInto("ai_runs")
      .values({
        organization_id: orgId,
        agent_key: "inteligencia-conta",
        trigger_type: "manual",
        mode: "real",
        status: "em_execucao",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await finishAiRunOnWorkflowFailureActivity({
      organizationId: orgId,
      runId: id,
      errorMessage: ERRO,
    });
    const linha = await db
      .selectFrom("ai_runs")
      .select("error_message")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    conferir(linha.error_message);
  });

  it("documents.error_message", async () => {
    const { id } = await db
      .insertInto("documents")
      .values({
        organization_id: orgId,
        company_id: null,
        opportunity_id: null,
        file_name: "a.pdf",
        storage_key: `t/${orgId}/a.pdf`,
        declared_mime_type: "application/pdf",
        size_bytes: "1",
        status: "processando",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await persistDocumentResultActivity({
      organizationId: orgId,
      documentId: id,
      status: "falha",
      scanVerdict: "error",
      errorMessage: ERRO,
    });
    const linha = await db
      .selectFrom("documents")
      .select("error_message")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    conferir(linha.error_message);
  });

  it("meetings.processing_error", async () => {
    const { id } = await db
      .insertInto("meetings")
      .values({
        organization_id: orgId,
        title: "máscara",
        kind: "externa",
        record_kind: "reuniao",
        scheduled_at: new Date().toISOString(),
        status: "processando",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await persistMeetingResultActivity({
      organizationId: orgId,
      meetingId: id,
      status: "falha",
      errorMessage: ERRO,
    });
    const linha = await db
      .selectFrom("meetings")
      .select("processing_error")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    conferir(linha.processing_error);
  });
});
