import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { discardAutomationBacklog, BACKLOG_DISCARD_REASON } from "../src/automations/discard-backlog.js";
import { travarFilaDeAutomacao } from "./helpers/fila-automacao.js";

/**
 * A-C-03 (decisão do dono, 06/12/2026): ao ligar o agendador, o acúmulo antigo de automation_runs é
 * DESCARTADO (marcado expirado) antes, sem executar nenhuma ação. Mesmo template de
 * automation-sweep.spec.ts (Postgres de teste, duas conexões). Os arquivos de teste rodam em
 * paralelo no mesmo banco: por isso o descarte usa `before` = 1 dia atrás (só pega os runs de 30
 * dias semeados aqui, nunca o run recém-criado de outro arquivo) e este teste não chama o sweep.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let db: Kysely<Database>;
let migratorDb: Kysely<Database>;
const orgs: string[] = [];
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
  while (orgs.length) await migratorDb.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
});
afterAll(async () => {
  await db.destroy();
  await migratorDb.destroy();
});

async function seed(statuses: string[]) {
  const orgId = randomUUID();
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: "a-c-03 (teste)", slug: `ac03-${orgId.slice(0, 8)}` })
    .execute();
  orgs.push(orgId);
  const company = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: "empresa a-c-03" })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const rule = await migratorDb
    .insertInto("automation_rules")
    .values({
      organization_id: orgId,
      name: "regra a-c-03",
      entity_type: "company",
      trigger_type: "registro_criado",
      action_type: "criar_tarefa",
      action_payload: JSON.stringify({ title: "Não pode nascer", description: null, priority: "media", assigneeUserId: null }),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const ids: string[] = [];
  for (const status of statuses) {
    const r = await migratorDb
      .insertInto("automation_runs")
      .values({
        organization_id: orgId,
        rule_id: rule.id,
        entity_type: "company",
        entity_id: company.id,
        trigger_event: "company.created",
        idempotency_key: `${rule.id}:ac03:${randomUUID()}`,
        status,
        created_at: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    ids.push(r.id);
  }
  return { orgId, ids };
}

const ONTEM = () => new Date(Date.now() - 86_400_000);
const statusOf = async (id: string) =>
  (await migratorDb.selectFrom("automation_runs").select(["status", "error", "finished_at"]).where("id", "=", id).executeTakeFirstOrThrow());

describe("discardAutomationBacklog", () => {
  it("ensaio conta por metadado e não altera nada", async () => {
    const { ids } = await seed(["pendente", "pendente"]);
    const r = await discardAutomationBacklog(db, { apply: false, before: ONTEM() });
    expect(r.pending).toBeGreaterThanOrEqual(2);
    expect(r.discarded).toBe(0);
    expect((await statusOf(ids[0]!)).status).toBe("pendente");
  });

  it("apply marca só os pendentes antigos como expirados, com motivo, sem criar tarefa", async () => {
    const { orgId, ids } = await seed(["pendente", "concluido", "falhou", "pendente"]);
    const r = await discardAutomationBacklog(db, { apply: true, before: ONTEM() });
    expect(r.discarded).toBeGreaterThanOrEqual(2);
    for (const i of [0, 3]) {
      const s = await statusOf(ids[i]!);
      expect(s.status).toBe("falhou");
      expect(s.error).toBe(BACKLOG_DISCARD_REASON);
      expect(s.finished_at).not.toBeNull();
    }
    expect((await statusOf(ids[1]!)).status).toBe("concluido");
    expect((await statusOf(ids[2]!)).error).toBeNull();

    // O sweep só lê `pendente`: nada do acúmulo descartado resta para ele, e nenhuma tarefa nasceu.
    const restam = await migratorDb
      .selectFrom("automation_runs")
      .select(["id"])
      .where("organization_id", "=", orgId)
      .where("status", "=", "pendente")
      .execute();
    expect(restam).toHaveLength(0);
    const tasks = await migratorDb.selectFrom("tasks").select(["id"]).where("organization_id", "=", orgId).execute();
    expect(tasks).toHaveLength(0);
  });

  it("run criado depois de `before` não é tocado", async () => {
    const { ids } = await seed(["pendente"]);
    const r = await discardAutomationBacklog(db, { apply: true, before: new Date(Date.now() - 60 * 86_400_000) });
    expect(r.discarded).toBe(0);
    expect((await statusOf(ids[0]!)).status).toBe("pendente");
  });
});
