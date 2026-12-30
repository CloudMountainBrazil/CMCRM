import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, diaDaOrganizacao, type Database } from "db";
import type { Kysely } from "kysely";
import { runDailyDigestSweep } from "../src/ai/daily-digest-sweep.js";

/**
 * doc 14 Fase 7 — primeiro teste de `infra/temporal` contra o banco real (nenhum dos sweeps
 * existentes tinha — `runAnalysisScheduleSweep` também não; `sla-sweep-workflow.spec.ts` mocka
 * a activity inteira). Carrega o MESMO `.env.test` que `apps/api` usa (`packages/db/.env.test`,
 * porta efêmera 5546) — cada teste cria/apaga sua própria organização sintética, mesmo padrão
 * de `apps/api/test/helpers/test-db.ts`, só que inserido direto aqui (não vale a pena um
 * pacote de helpers novo para 1 arquivo de teste).
 */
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

async function seedOrgWithUser(namePrefix: string): Promise<{ orgId: string; userId: string }> {
  const orgId = randomUUID();
  const slug = `${namePrefix}-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${namePrefix} (teste digest)`, slug })
    .execute();
  const user = await migratorDb
    .insertInto("users")
    .values({
      organization_id: orgId,
      email: `user@${slug}.test`,
      name: "Usuário de teste",
      role: "org_admin",
      is_master_email: false,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  createdOrgIds.push(orgId);
  return { orgId, userId: user.id };
}

async function seedOrgEmailConnection(orgId: string): Promise<void> {
  await migratorDb
    .insertInto("integration_custom_email_connections")
    .values({
      organization_id: orgId,
      user_id: null,
      imap_host: "imap.exemplo.com",
      imap_port: 993,
      smtp_host: "smtp.exemplo.com",
      smtp_port: 465,
      username: "digest@exemplo.com",
      // eslint-disable-next-line sonarjs/no-hardcoded-passwords -- fixture de teste, nunca uma senha real
      password_encrypted: "cifrado-fake-de-teste",
      status: "conectado",
    })
    .execute();
}

describe("runDailyDigestSweep — fase 'preparar' do digest proativo (doc 14 Fase 7, contra o banco real)", () => {
  it("usuário com digest ligado, canal configurado, sem briefing de hoje: reserva daily_briefings + ai_runs e entra em needsGeneration", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase07-digest-sweep-needs-gen");
    await seedOrgEmailConnection(orgId);
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({
        organization_id: orgId,
        user_id: userId,
        digest_enabled: true,
        digest_channel: "email",
      })
      .execute();

    const result = await runDailyDigestSweep(appDb);
    const mine = result.needsGeneration.filter((i) => i.userId === userId);
    expect(mine).toHaveLength(1);
    expect(mine[0].organizationId).toBe(orgId);

    const briefing = await migratorDb
      .selectFrom("daily_briefings")
      .select(["status", "ai_run_id as aiRunId"])
      .where("user_id", "=", userId)
      .executeTakeFirstOrThrow();
    expect(briefing.status).toBe("em_execucao");
    expect(briefing.aiRunId).toBe(mine[0].runId);

    const run = await migratorDb
      .selectFrom("ai_runs")
      .select(["agent_key as agentKey", "trigger_type as triggerType", "status"])
      .where("id", "=", mine[0].runId)
      .executeTakeFirstOrThrow();
    expect(run.agentKey).toBe("assistente-comercial");
    expect(run.triggerType).toBe("agendado");
    expect(run.status).toBe("em_execucao");
  });

  it("briefing de hoje já concluído: entra em readyToSend, NUNCA gera de novo (índice único respeitado)", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase07-digest-sweep-ready");
    await seedOrgEmailConnection(orgId);
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({
        organization_id: orgId,
        user_id: userId,
        digest_enabled: true,
        digest_channel: "email",
      })
      .execute();
    await migratorDb
      .insertInto("daily_briefings")
      .values({
        organization_id: orgId,
        user_id: userId,
        briefing_date: diaDaOrganizacao("America/Sao_Paulo"),
        lines: JSON.stringify(["- prioridade", "- risco", "- ação"]),
        status: "concluido",
      })
      .execute();

    const result = await runDailyDigestSweep(appDb);
    expect(result.readyToSend.filter((i) => i.userId === userId)).toHaveLength(1);
    expect(result.needsGeneration.filter((i) => i.userId === userId)).toHaveLength(0);

    const briefingsCount = await migratorDb
      .selectFrom("daily_briefings")
      .select(({ fn }) => [fn.count<number>("id").as("count")])
      .where("user_id", "=", userId)
      .executeTakeFirstOrThrow();
    expect(Number(briefingsCount.count)).toBe(1); // continua sendo a mesma linha, nenhuma segunda foi inserida
  });

  it("já recebeu digest hoje (last_digest_sent_at = hoje): nunca reenviado 2x no mesmo dia", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase07-digest-sweep-already-sent");
    await seedOrgEmailConnection(orgId);
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({
        organization_id: orgId,
        user_id: userId,
        digest_enabled: true,
        digest_channel: "email",
        last_digest_sent_at: new Date().toISOString(),
      })
      .execute();

    const result = await runDailyDigestSweep(appDb);
    expect(result.needsGeneration.filter((i) => i.userId === userId)).toHaveLength(0);
    expect(result.readyToSend.filter((i) => i.userId === userId)).toHaveLength(0);
    expect(result.skipped.filter((i) => i.userId === userId)).toHaveLength(0); // nem due, nem pulado — já resolvido
  });

  it("canal e-mail sem conexão da organização configurada: pula com 'pulado_canal_nao_configurado', nunca gera briefing", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase07-digest-sweep-no-channel");
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({
        organization_id: orgId,
        user_id: userId,
        digest_enabled: true,
        digest_channel: "email",
      })
      .execute();

    const result = await runDailyDigestSweep(appDb);
    const mine = result.skipped.filter((i) => i.userId === userId);
    expect(mine).toEqual([
      { organizationId: orgId, userId, reason: "pulado_canal_nao_configurado" },
    ]);
    expect(result.needsGeneration.filter((i) => i.userId === userId)).toHaveLength(0);

    const briefing = await migratorDb
      .selectFrom("daily_briefings")
      .select(["id"])
      .where("user_id", "=", userId)
      .executeTakeFirst();
    expect(briefing).toBeUndefined(); // nenhum custo de geração para um digest que não seria entregue
  });

  it("digest_enabled = false: usuário nunca aparece em nenhuma lista", async () => {
    const { orgId, userId } = await seedOrgWithUser("fase07-digest-sweep-disabled");
    await seedOrgEmailConnection(orgId);
    await migratorDb
      .insertInto("today_digest_preferences")
      .values({
        organization_id: orgId,
        user_id: userId,
        digest_enabled: false,
        digest_channel: null,
      })
      .execute();

    const result = await runDailyDigestSweep(appDb);
    expect(result.needsGeneration.filter((i) => i.userId === userId)).toHaveLength(0);
    expect(result.readyToSend.filter((i) => i.userId === userId)).toHaveLength(0);
    expect(result.skipped.filter((i) => i.userId === userId)).toHaveLength(0);
  });
});
