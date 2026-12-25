import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { runAnalysisScheduleSweep } from "../src/ai/analysis-schedule-sweep.js";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda de apps/api/test/setup.ts).",
  );
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
const createdOrgIds: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});

afterEach(async () => {
  while (createdOrgIds.length > 0) {
    const id = createdOrgIds.pop()!;
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  }
});

afterAll(async () => {
  await migratorDb.destroy();
  await appDb.destroy();
});

describe("análise agendada: a trava do pedido direto vale na hora de rodar", () => {
  it("agendamento de quem não pode é desligado, avisa o dono uma vez e não cria execução", async () => {
    const orgId = randomUUID();
    createdOrgIds.push(orgId);
    await migratorDb
      .insertInto("organizations")
      .values({ id: orgId, name: "trava (teste)", slug: `trava-${orgId.slice(0, 8)}` })
      .execute();
    const donos: Record<string, string> = {};
    for (const [nome, role] of [
      ["admin", "org_admin"],
      ["semperfil", "member"],
    ] as const) {
      const user = await migratorDb
        .insertInto("users")
        .values({
          organization_id: orgId,
          email: `${nome}@${orgId.slice(0, 8)}.test`,
          name: nome,
          role,
          is_master_email: false,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      donos[nome] = user.id;
      await migratorDb
        .insertInto("ai_analysis_schedules")
        .values({
          organization_id: orgId,
          created_by_user_id: user.id,
          name: nome,
          prompt: "p",
          cadence: "diaria",
          next_run_at: new Date(Date.now() - 60_000).toISOString(),
        })
        .execute();
    }
    await migratorDb
      .updateTable("organizations")
      .set({ ai_enabled: true })
      .where("id", "=", orgId)
      .execute();

    await runAnalysisScheduleSweep(appDb);
    await runAnalysisScheduleSweep(appDb);

    const agendas = await migratorDb
      .selectFrom("ai_analysis_schedules")
      .select(["name", "enabled", "last_run_status as status"])
      .where("organization_id", "=", orgId)
      .orderBy("name")
      .execute();
    expect(agendas).toEqual([
      { name: "admin", enabled: true, status: "disparado" },
      { name: "semperfil", enabled: false, status: "pulado_sem_permissao" },
    ]);
    const runs = await migratorDb
      .selectFrom("ai_runs")
      .select("created_by_user_id as userId")
      .where("organization_id", "=", orgId)
      .execute();
    expect(runs).toEqual([{ userId: donos.admin }]);
    const avisos = await migratorDb
      .selectFrom("notifications")
      .select("user_id as userId")
      .where("organization_id", "=", orgId)
      .execute();
    expect(avisos).toEqual([{ userId: donos.semperfil }]);
  });
});
