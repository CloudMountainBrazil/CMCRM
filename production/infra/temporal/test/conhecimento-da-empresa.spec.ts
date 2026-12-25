import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { conhecimentoDaEmpresa } from "../src/ai/agent-runtime.js";

/** A base de conhecimento da Administração chega aos agentes; a arquivada e a de outra organização não. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let dono: Kysely<Database>;
let app: Kysely<Database>;
const orgs = [randomUUID(), randomUUID()] as const;

beforeAll(async () => {
  dono = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  for (const id of orgs) {
    await dono
      .insertInto("organizations")
      .values({ id, name: "Conhecimento", slug: `kb-${id.slice(0, 8)}` })
      .execute();
  }
});
afterAll(async () => {
  await dono
    .deleteFrom("organizations")
    .where("id", "in", [...orgs])
    .execute();
  await app.destroy();
  await dono.destroy();
});

describe("conhecimento da empresa no texto de sistema dos agentes", () => {
  it("inclui só as entradas ativas da própria organização", async () => {
    expect(await conhecimentoDaEmpresa(app, orgs[0])).toBe("");
    const entrada = (organization_id: string, title: string, archived_at: string | null) =>
      dono
        .insertInto("ai_knowledge_entries")
        .values({ organization_id, title, content: `texto de ${title}`, archived_at } as never)
        .execute();
    await entrada(orgs[0], "Prazo de entrega", null);
    await entrada(orgs[0], "Antiga", new Date().toISOString());
    await entrada(orgs[1], "De outra empresa", null);
    const texto = await conhecimentoDaEmpresa(app, orgs[0]);
    expect(texto).toContain("texto de Prazo de entrega");
    expect(texto).not.toContain("Antiga");
    expect(texto).not.toContain("outra empresa");
  });
});
