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
 * CRM-AU (dono, 07/12/2026, "Tarefa vai ao dono da oportunidade"): a ação `criar_tarefa` atribui
 * SEMPRE ao dono do registro que disparou, ignorando o `assigneeUserId` fixo da regra. Sem dono:
 * o criador, se ativo; senão o `org_admin` ativo mais antigo (mesma regra do CRM-B3). Mesmo
 * template de `automation-sweep.spec.ts` (Postgres de teste real, `runAutomationSweep` direto).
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
    .values({ id: orgId, name: `${prefix} (CRM-AU)`, slug: `${prefix}-${orgId.slice(0, 8)}` })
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

/** Regra `criar_tarefa` (com ou sem responsável fixo, como as regras antigas) + run pendente; devolve o assignee gravado. */
async function runTask(orgId: string, oppId: string, fixedAssignee: string | null) {
  const rule = await migratorDb
    .insertInto("automation_rules")
    .values({
      organization_id: orgId,
      name: "Tarefa AU",
      entity_type: "opportunity",
      trigger_type: "registro_criado",
      action_type: "criar_tarefa",
      action_payload: JSON.stringify({
        title: "Acompanhar",
        description: null,
        priority: "media",
        assigneeUserId: fixedAssignee,
      }),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const run = await migratorDb
    .insertInto("automation_runs")
    .values({
      organization_id: orgId,
      rule_id: rule.id,
      entity_type: "opportunity",
      entity_id: oppId,
      trigger_event: "opportunity.created",
      idempotency_key: `${rule.id}:opportunity:${oppId}:registro_criado::au-${randomUUID()}`,
      status: "pendente",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  await runAutomationSweep(db);
  const done = await migratorDb
    .selectFrom("automation_runs")
    .select(["status"])
    .where("id", "=", run.id)
    .executeTakeFirstOrThrow();
  expect(done.status).toBe("concluido");
  const tasks = await migratorDb
    .selectFrom("tasks")
    .select(["assignee_user_id as assignee"])
    .where("organization_id", "=", orgId)
    .where("opportunity_id", "=", oppId)
    .execute();
  expect(tasks).toHaveLength(1);
  return tasks[0]!.assignee;
}

describe("CRM-AU: tarefa de automação vai ao dono do registro que disparou", () => {
  it("oportunidade do Exec A dispara -> tarefa do A, mesmo com responsável fixo B na regra", async () => {
    const { orgId, user } = await seedOrg("au-dono");
    const a = await user("exec-a", "member");
    const b = await user("exec-b", "member");
    await user("admin", "org_admin");
    const opp = await seedOpportunity(orgId, a, b);
    expect(await runTask(orgId, opp, b)).toBe(a);
  });

  it("regra antiga com responsável fixo continua funcionando (o fixo é ignorado); sem o campo também", async () => {
    const { orgId, user } = await seedOrg("au-legado");
    const a = await user("exec-a", "member");
    const b = await user("exec-b", "member");
    const opp1 = await seedOpportunity(orgId, a, null);
    expect(await runTask(orgId, opp1, b)).toBe(a);
    const opp2 = await seedOpportunity(orgId, a, null);
    expect(await runTask(orgId, opp2, null)).toBe(a);
  });

  it("entidade sem dono -> o criador ativo (mesmo com responsável fixo na regra)", async () => {
    const { orgId, user } = await seedOrg("au-criador");
    const criador = await user("criador", "member");
    const b = await user("exec-b", "member");
    await user("admin", "org_admin");
    const opp = await seedOpportunity(orgId, null, criador);
    expect(await runTask(orgId, opp, b)).toBe(criador);
  });

  it("sem dono e sem criador ativo -> o org_admin ativo mais antigo", async () => {
    const { orgId, user } = await seedOrg("au-admin");
    const desligado = await user("desligado", "member", "inativo");
    await user("admin-novo", "org_admin", "ativo", "2026-06-01T00:00:00Z");
    const adminAntigo = await user("admin-antigo", "org_admin", "ativo", "2026-01-01T00:00:00Z");
    await user("admin-inativo-mais-velho", "org_admin", "inativo", "2025-01-01T00:00:00Z");
    const opp = await seedOpportunity(orgId, null, desligado);
    expect(await runTask(orgId, opp, null)).toBe(adminAntigo);
    const opp2 = await seedOpportunity(orgId, null, null);
    expect(await runTask(orgId, opp2, desligado)).toBe(adminAntigo);
  });
});
