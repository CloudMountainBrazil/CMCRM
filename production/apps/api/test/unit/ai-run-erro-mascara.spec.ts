import { randomUUID } from "node:crypto";
import { createDb, createPool } from "db";
import { describe, expect, it } from "vitest";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";

/** `ai_runs.error_message` gravado pela API não carrega credencial em claro (22/12/2026). */
describe("ai_runs.error_message pela API", () => {
  it("mascara o segredo antes de gravar", async () => {
    const db = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
    const organizationId = randomUUID();
    await db
      .insertInto("organizations")
      .values({
        id: organizationId,
        name: "máscara api (teste)",
        slug: `mascara-api-${organizationId.slice(0, 8)}`,
      })
      .execute();
    const servico = new AiRunsService(db);
    const contexto = { organizationId } as Parameters<AiRunsService["create"]>[0];
    const { id } = await servico.create(contexto, {
      agentKey: "inteligencia-conta",
      triggerType: "manual",
      mode: "real",
    });
    await servico.complete(contexto, id, {
      status: "falha",
      errorMessage: "falha ao chamar o par com x-pair-key: SEG-API-8888",
    });
    const linha = await db
      .selectFrom("ai_runs")
      .select("error_message")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(linha.error_message).toContain("falha ao chamar");
    expect(linha.error_message).not.toContain("SEG-API-8888");
    await db.destroy();
  });
});
