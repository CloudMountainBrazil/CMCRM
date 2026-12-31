import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { runAutomationSweep } from "../src/automations/sweep.js";
import { travarFilaDeAutomacao } from "./helpers/fila-automacao.js";

/**
 * Dado do registro no título e na descrição: preenchido na execução, só com o que quem recebe a
 * tarefa pode ler. `runAutomationSweep` direto sobre Postgres de teste.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let db: Kysely<Database>;
let migratorDb: Kysely<Database>;
const createdOrgIds: string[] = [];

let soltarFila: (() => Promise<void>) | undefined;
beforeAll(async () => {
  soltarFila = await travarFilaDeAutomacao();
}, 180_000);
// Registrado primeiro: os ganchos `after*` rodam em ordem inversa, então solta depois da limpeza.
afterAll(async () => {
  await soltarFila?.();
});

beforeAll(() => {
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  while (createdOrgIds.length > 0) {
    await migratorDb.deleteFrom("organizations").where("id", "=", createdOrgIds.pop()!).execute();
  }
});

afterAll(async () => {
  await db.destroy();
  await migratorDb.destroy();
});

async function seedOrg(prefix: string) {
  const orgId = randomUUID();
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${prefix} (texto)`, slug: `${prefix}-${orgId.slice(0, 8)}` })
    .execute();
  createdOrgIds.push(orgId);
  const user = async (email: string, role: string, status = "ativo", createdAt?: string) =>
    (
      await migratorDb
        .insertInto("users")
        .values({
          organization_id: orgId,
          email: `${email}-${orgId.slice(0, 6)}@au.test`,
          name: email,
          role,
          status,
          ...(createdAt ? { created_at: createdAt } : {}),
        } as never)
        .returning(["id"])
        .executeTakeFirstOrThrow()
    ).id;
  return { orgId, user };
}

/** Oportunidade criada com o ator `actor` na GUC do audit_log (é como a API grava o "criador"). */
async function seedOpportunity(orgId: string, ownerId: string | null, actor: string | null) {
  const pipeline = await migratorDb
    .insertInto("pipelines")
    .values({ organization_id: orgId, name: "P AU", is_default: true })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const stage = await migratorDb
    .insertInto("stages")
    .values({
      organization_id: orgId,
      pipeline_id: pipeline.id,
      key: "negociacao",
      name: "Negociação",
      stage_order: 1,
      type: "aberta",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const company = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: "Empresa AU" })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return migratorDb.transaction().execute(async (trx) => {
    await sql`select set_config('app.current_actor_user_id', ${actor ?? ""}, true)`.execute(trx);
    return (
      await trx
        .insertInto("opportunities")
        .values({
          organization_id: orgId,
          name: "Opp AU",
          company_id: company.id,
          pipeline_id: pipeline.id,
          stage_id: stage.id,
          owner_user_id: ownerId,
        } as never)
        .returning(["id"])
        .executeTakeFirstOrThrow()
    ).id;
  });
}

const p = (peca: string) => `\uE000${peca}\uE001`;
const TITULO = `Ligar para ${p("empresa")}: ${p("negocio")} (${p("valor")})`;
const DESCRICAO = `${p("vertical")} / ${p("responsavel")}`;

async function rodar(orgId: string, oppId: string) {
  const rule = await migratorDb
    .insertInto("automation_rules")
    .values({
      organization_id: orgId,
      name: "Tarefa com dado",
      entity_type: "opportunity",
      trigger_type: "registro_criado",
      action_type: "criar_tarefa",
      action_payload: JSON.stringify({ title: TITULO, description: DESCRICAO, priority: "media" }),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  await migratorDb
    .insertInto("automation_runs")
    .values({
      organization_id: orgId,
      rule_id: rule.id,
      entity_type: "opportunity",
      entity_id: oppId,
      trigger_event: "opportunity.created",
      idempotency_key: `${rule.id}:${randomUUID()}`,
      status: "pendente",
    })
    .execute();
  await runAutomationSweep(db);
  return migratorDb
    .selectFrom("tasks")
    .select(["title", "description"])
    .where("opportunity_id", "=", oppId)
    .executeTakeFirstOrThrow();
}

describe("dado do registro no texto da tarefa", () => {
  it("preenche para o dono; vazio vira texto neutro; o que vem do registro não é reinterpretado", async () => {
    const { orgId, user } = await seedOrg("txt-dono");
    const a = await user("exec-a", "member");
    const opp = await seedOpportunity(orgId, a, null);
    await migratorDb
      .updateTable("opportunities")
      .set({ name: `Rede ${p("valor")}\nnova` })
      .where("id", "=", opp)
      .execute();
    const tarefa = await rodar(orgId, opp);
    expect(tarefa.title).toBe("Ligar para Empresa AU: Rede  valor nova (sem valor)");
    expect(tarefa.description).toBe("sem vertical / exec-a");
  });

  it("quem recebe não pode ler o registro (sem dono; o criador só vê o próprio): nada vaza", async () => {
    const { orgId, user } = await seedOrg("txt-sem-acesso");
    const criador = await user("criador", "member");
    const opp = await seedOpportunity(orgId, null, criador);
    const tarefa = await rodar(orgId, opp);
    expect(tarefa.title).toBe("Ligar para não disponível: não disponível (não disponível)");
    expect(tarefa.description).toBe("não disponível / não disponível");
  });
});
