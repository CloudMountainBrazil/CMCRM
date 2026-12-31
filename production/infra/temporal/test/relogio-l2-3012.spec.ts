import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { runDailyDigestSweep } from "../src/ai/daily-digest-sweep.js";
import { captureAccountHealthSnapshots } from "../src/health/account-health-snapshot.js";

/** F02 no worker: resumo diário e fechamento vencido pelo dia de cada organização. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}

vi.mock("../src/integrations/digest-email.js", () => ({
  sendDigestEmail: vi.fn(async () => ({})),
}));
const { runSlaSweep, finalizeDigestForUserActivity } = await import("../src/activities.js");

// 23h de 29/12 em São Paulo, 11h de 30/12 em Tóquio.
const INSTANTE = new Date("2026-12-30T02:00:00Z");
let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});
afterAll(async () => {
  for (const id of orgs)
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  await migratorDb.destroy();
  await appDb.destroy();
});

async function montar(timezone: string, fechamento: string) {
  const orgId = randomUUID();
  const slug = `l2-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: slug, slug, timezone })
    .execute();
  orgs.push(orgId);
  const userId = (
    await migratorDb
      .insertInto("users")
      .values({ organization_id: orgId, email: `u@${slug}.test`, name: "U", role: "org_admin" })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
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
  const companyId = (
    await migratorDb
      .insertInto("companies")
      .values({ organization_id: orgId, name: "E" })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
  const pipelineId = (
    await migratorDb
      .insertInto("pipelines")
      .values({ organization_id: orgId, name: "F", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
  const stageId = (
    await migratorDb
      .insertInto("stages")
      .values({
        organization_id: orgId,
        pipeline_id: pipelineId,
        key: "n",
        name: "N",
        stage_order: 1,
        type: "aberta",
      })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
  await migratorDb
    .insertInto("opportunities")
    .values({
      organization_id: orgId,
      name: "Negócio",
      company_id: companyId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      value: "1",
      owner_user_id: userId,
      expected_close_date: fechamento,
    })
    .execute();
  return { orgId, userId };
}

const preferencia = (l: { orgId: string; userId: string }, enviado: string | null) =>
  migratorDb
    .insertInto("today_digest_preferences")
    .values({
      organization_id: l.orgId,
      user_id: l.userId,
      digest_enabled: true,
      digest_channel: "email",
      last_digest_sent_at: enviado,
    })
    .execute();

describe("F02: relógio no worker", () => {
  it("varredura do resumo: 'já enviado hoje' e a data da linha seguem o fuso de cada organização", async () => {
    const sp = await montar("America/Sao_Paulo", "2027-01-31");
    const tk = await montar("Asia/Tokyo", "2027-01-31");
    // Enviado às 12h de 29/12 UTC: ainda é "hoje" em São Paulo e já é "ontem" em Tóquio.
    await preferencia(sp, "2026-12-29T12:00:00Z");
    await preferencia(tk, "2026-12-29T12:00:00Z");
    const resultado = await runDailyDigestSweep(appDb, INSTANTE);
    const gerar = resultado.needsGeneration.map((i) => i.userId);
    expect(gerar).not.toContain(sp.userId);
    expect(gerar).toContain(tk.userId);
    const linhas = await migratorDb
      .selectFrom("daily_briefings")
      .select((eb) => eb.ref("briefing_date").$castTo<Date>().as("dia"))
      .where("user_id", "=", tk.userId)
      .execute();
    // daily-digest-sweep.spec varre todas as organizações com o relógio real, em paralelo, e pode
    // criar outra linha (a de hoje) para este usuário: a desta varredura é a de 30/12, nunca 29/12.
    const dias = linhas.map((l) => new Date(l.dia).toISOString().slice(0, 10));
    expect(dias).toContain("2026-12-30");
    expect(dias).not.toContain("2026-12-29");
  });

  it("execução que termina depois da virada do dia não perde o resumo", async () => {
    const l = await montar("America/Sao_Paulo", "2027-01-31");
    await preferencia(l, null);
    const runId = (
      await migratorDb
        .insertInto("ai_runs")
        .values({
          organization_id: l.orgId,
          agent_key: "assistente-comercial",
          trigger_type: "agendado",
          mode: "real",
          status: "concluido",
          input_snapshot: "{}",
          output: JSON.stringify({ summary: "- um\n- dois\n- três" }),
          created_by_user_id: l.userId,
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    await migratorDb
      .insertInto("daily_briefings")
      .values({
        organization_id: l.orgId,
        user_id: l.userId,
        briefing_date: "2026-12-01",
        lines: "[]",
        status: "em_execucao",
        ai_run_id: runId,
      })
      .execute();
    expect(
      await finalizeDigestForUserActivity({ runId, organizationId: l.orgId, userId: l.userId }),
    ).toEqual({
      sent: true,
      reason: "enviado",
    });
    const linha = await migratorDb
      .selectFrom("daily_briefings")
      .select(["status", "lines"])
      .where("user_id", "=", l.userId)
      .executeTakeFirstOrThrow();
    expect(linha).toEqual({ status: "concluido", lines: ["um", "dois", "três"] });
  });

  it("varredura de SLA e saúde da conta: vencido só onde o dia local já passou", async () => {
    // Datas relativas ao relógio real: estas rotinas não recebem o instante.
    const agora = new Date();
    const dia = (fuso: string) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: fuso }).format(agora);
    // "Hoje" de cada ponta do planeta: nunca está vencido na própria organização.
    const oeste = await montar("Pacific/Pago_Pago", dia("Pacific/Pago_Pago"));
    const ontemNoLeste = new Date(Date.parse(dia("Pacific/Kiritimati")) - 86_400_000)
      .toISOString()
      .slice(0, 10);
    const leste = await montar("Pacific/Kiritimati", ontemNoLeste);
    await runSlaSweep();
    await captureAccountHealthSnapshots(appDb);
    // A data aparece para a pessoa como dia/mês/ano, na tarefa e no registro do alerta.
    const [ano, mes, diaDoMes] = ontemNoLeste.split("-");
    const emPortugues = `(${diaDoMes}/${mes}/${ano})`;
    const tarefa = await migratorDb
      .selectFrom("tasks")
      .select("description")
      .where("organization_id", "=", leste.orgId)
      .executeTakeFirstOrThrow();
    expect(tarefa.description).toContain(emPortugues);
    const alerta = await migratorDb
      .selectFrom("sla_events")
      .select("detail")
      .where("organization_id", "=", leste.orgId)
      .executeTakeFirstOrThrow();
    expect(alerta.detail).toContain(emPortugues);
    const eventos = (orgId: string) =>
      migratorDb
        .selectFrom("sla_events")
        .select("days_overdue as dias")
        .where("organization_id", "=", orgId)
        .where("kind", "=", "fechamento_atrasado")
        .execute();
    const vencidasNaConta = async (orgId: string) =>
      (
        (
          await migratorDb
            .selectFrom("account_health_snapshots")
            .select("metrics")
            .where("organization_id", "=", orgId)
            .executeTakeFirstOrThrow()
        ).metrics as { openOpportunitiesOverdueClose: number }
      ).openOpportunitiesOverdueClose;
    expect(await eventos(oeste.orgId)).toEqual([]);
    expect(await eventos(leste.orgId)).toEqual([{ dias: 1 }]);
    expect(await vencidasNaConta(oeste.orgId)).toBe(0);
    expect(await vencidasNaConta(leste.orgId)).toBe(1);
  });
});
