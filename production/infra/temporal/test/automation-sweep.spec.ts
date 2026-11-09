import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { encryptSecret } from "integrations-security";
import type { Kysely } from "kysely";
import { runAutomationSweep, ACTION_RUNS_PER_ORG_PER_MINUTE } from "../src/automations/sweep.js";

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Mesmo template de
 * `sla-sweep-deleted-opportunity.spec.ts`/`expire-stuck-ai-runs.spec.ts`: Postgres de teste
 * real (porta de `CMCRM_TEST_PG_PORT`, default 5546), organização sintética criada e apagada
 * por teste. Chama `runAutomationSweep(db)` DIRETO — sem `TestWorkflowEnvironment` — porque o
 * que esta onda precisa provar é a atomicidade "ação + automation_runs concluído" dentro da
 * própria activity, não o retry do Temporal (isso já está provado para o padrão geral em
 * `sla-sweep-workflow.spec.ts`, mesmo `proxyActivities`).
 *
 * Prova central do contrato: "activity de criar tarefa cria UMA tarefa mesmo reexecutada" —
 * chama `runAutomationSweep` DUAS vezes sobre o MESMO `automation_runs` já 'concluido' na
 * primeira chamada (simula a activity inteira sendo reexecutada, ex. retry do Temporal) e
 * confere que a segunda chamada não processa o run de novo (filtro `status = 'pendente'`) —
 * nenhuma tarefa duplicada.
 *
 * Onda 3 acrescenta `chamar_webhook`/`enviar_email` — mesma chave `INTEGRATIONS_TOKEN_
 * ENCRYPTION_KEY` de `readai-webhook.spec.ts` (apps/api), gerada aqui se o ambiente não tiver.
 */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE — abortando (mesma guarda de apps/api/test/setup.ts).",
  );
}

/**
 * Duas conexões, mesmo motivo de `apps/api/test/helpers/test-db.ts`: `cmcrm_app` (RLS
 * forçado, sem permissão de escrever `organizations`) é o role de produção — `db` (o que
 * `runAutomationSweep` recebe) tem que ser esta, para o teste provar o caminho real. Fixture
 * (criar org/empresa/regra/run) e as asserções depois passam por `migratorDb`
 * (`cmcrm_migrator`, ignora RLS), mesmo papel de `cmcrm_bootstrap` em produção.
 */
let db: Kysely<Database>;
let migratorDb: Kysely<Database>;
const createdOrgIds: string[] = [];

beforeAll(() => {
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  while (createdOrgIds.length > 0) {
    const id = createdOrgIds.pop()!;
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  }
});

afterAll(async () => {
  await db.destroy();
  await migratorDb.destroy();
});

interface Fixture {
  orgId: string;
  companyId: string;
  ruleId: string;
  runId: string;
}

async function seedOrgAndCompany(namePrefix: string): Promise<{ orgId: string; companyId: string }> {
  const orgId = randomUUID();
  const slug = `${namePrefix}-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${namePrefix} (teste U-CRMB-22)`, slug })
    .execute();
  createdOrgIds.push(orgId);

  const company = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: `${namePrefix} empresa` })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return { orgId, companyId: company.id };
}

async function seedPendingCriarTarefaRun(namePrefix: string): Promise<Fixture> {
  const { orgId, companyId } = await seedOrgAndCompany(namePrefix);

  const rule = await migratorDb
    .insertInto("automation_rules")
    .values({
      organization_id: orgId,
      name: "Tarefa de boas-vindas (teste sweep)",
      entity_type: "company",
      trigger_type: "registro_criado",
      action_type: "criar_tarefa",
      action_payload: JSON.stringify({
        title: "Ligar para a empresa nova",
        description: null,
        priority: "media",
        assigneeUserId: null,
      }),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  const run = await migratorDb
    .insertInto("automation_runs")
    .values({
      organization_id: orgId,
      rule_id: rule.id,
      entity_type: "company",
      entity_id: companyId,
      trigger_event: "company.created",
      idempotency_key: `${rule.id}:company:${companyId}:registro_criado::teste-sweep-${randomUUID()}`,
      status: "pendente",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  return { orgId, companyId, ruleId: rule.id, runId: run.id };
}

describe("runAutomationSweep: outbox do motor de automação (U-CRMB-22 onda 2)", () => {
  it("processa o run pendente, cria a tarefa e marca 'concluido'", async () => {
    const fixture = await seedPendingCriarTarefaRun("qaf3-sweep-ok");

    const result = await runAutomationSweep(db);
    expect(result.processed).toBeGreaterThanOrEqual(1);

    const run = await migratorDb
      .selectFrom("automation_runs")
      .select(["status", "result"])
      .where("id", "=", fixture.runId)
      .executeTakeFirstOrThrow();
    expect(run.status).toBe("concluido");

    const tasks = await migratorDb
      .selectFrom("tasks")
      .select(["id", "origin"])
      .where("organization_id", "=", fixture.orgId)
      .where("company_id", "=", fixture.companyId)
      .execute();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.origin).toBe("automacao");
  });

  it("reexecutar o sweep sobre o mesmo run (já 'concluido') NÃO cria uma segunda tarefa", async () => {
    const fixture = await seedPendingCriarTarefaRun("qaf3-sweep-reexec");

    await runAutomationSweep(db);
    // Simula a activity inteira sendo reexecutada (ex. retry do worker do Temporal) — o run já
    // está 'concluido', então esta segunda chamada não deve reprocessá-lo.
    await runAutomationSweep(db);

    const tasks = await migratorDb
      .selectFrom("tasks")
      .select(["id"])
      .where("organization_id", "=", fixture.orgId)
      .where("company_id", "=", fixture.companyId)
      .execute();
    expect(tasks).toHaveLength(1);

    const run = await migratorDb
      .selectFrom("automation_runs")
      .select(["status"])
      .where("id", "=", fixture.runId)
      .executeTakeFirstOrThrow();
    expect(run.status).toBe("concluido");
  });
});

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026) — ações externas, ponta a
 * ponta contra o banco de teste real (RLS, `automation_runs` como ledger). A mecânica de
 * rede/assinatura do webhook já está provada isolada em `webhook-client.spec.ts`; aqui o que
 * se prova é a integração com o sweep: teto de EXECUÇÃO EFETIVA por organização por minuto
 * (`chamar_webhook` E `enviar_email`, ressalva (a)/(c) da revisão de segurança,
 * U-CRMB-22-RESSALVAS-WEBHOOK, dono 09/11/2026) deixa o run 'pendente' com `defer_reason`
 * (ressalva b — NUNCA 'falhou', reconsiderado no próximo ciclo), e host-guard/conexão
 * ausente do e-mail continuam terminando em `status = 'falhou'` com motivo gravado (erro
 * REAL, não tráfego) — nunca um 500/crash do worker.
 */
describe("runAutomationSweep onda 3 — chamar_webhook/enviar_email (U-CRMB-22)", () => {
  it("chamar_webhook: teto de execução efetiva por organização por minuto estourado → run ADIADO (fica pendente, com motivo), nunca falhou, nunca chama rede", async () => {
    const { orgId, companyId } = await seedOrgAndCompany("qaf3-sweep-webhook-limite");

    const rule = await migratorDb
      .insertInto("automation_rules")
      .values({
        organization_id: orgId,
        name: "Webhook de teste (teto)",
        entity_type: "company",
        trigger_type: "registro_criado",
        action_type: "chamar_webhook",
        action_payload: JSON.stringify({
          url: "https://destino.invalido.exemplo/hook",
          secretEncrypted: encryptSecret("segredo-teste"),
        }),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Preenche o teto com runs JÁ EXECUTADOS de verdade (`started_at` dentro da janela) —
    // ressalva (a): contar por `created_at` do enfileiramento (como media a versão anterior
    // deste teste) mediria enfileiramento, não tráfego de saída real.
    const now = new Date().toISOString();
    const fillerValues = Array.from({ length: ACTION_RUNS_PER_ORG_PER_MINUTE }, () => ({
      organization_id: orgId,
      rule_id: rule.id,
      entity_type: "company",
      entity_id: companyId,
      trigger_event: "company.created",
      idempotency_key: `${rule.id}:company:${companyId}:registro_criado::teto-${randomUUID()}`,
      status: "concluido" as const,
      started_at: now,
      finished_at: now,
    }));
    await migratorDb.insertInto("automation_runs").values(fillerValues).execute();

    const run = await migratorDb
      .insertInto("automation_runs")
      .values({
        organization_id: orgId,
        rule_id: rule.id,
        entity_type: "company",
        entity_id: companyId,
        trigger_event: "company.created",
        idempotency_key: `${rule.id}:company:${companyId}:registro_criado::teto-excedente-${randomUUID()}`,
        status: "pendente",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const result = await runAutomationSweep(db);
    expect(result.deferred).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBe(0);

    const updated = await migratorDb
      .selectFrom("automation_runs")
      .select(["status", "error", "defer_reason", "started_at"])
      .where("id", "=", run.id)
      .executeTakeFirstOrThrow();
    expect(updated.status).toBe("pendente");
    expect(updated.started_at).toBeNull();
    expect(updated.error).toBeNull();
    expect(updated.defer_reason).toMatch(/limite/i);
  });

  it("enviar_email: MESMO teto por organização por minuto (separado do de chamar_webhook) estourado → run ADIADO, nunca falhou", async () => {
    const { orgId, companyId } = await seedOrgAndCompany("qaf3-sweep-email-limite");

    const rule = await migratorDb
      .insertInto("automation_rules")
      .values({
        organization_id: orgId,
        name: "E-mail de teste (teto)",
        entity_type: "company",
        trigger_type: "registro_criado",
        action_type: "enviar_email",
        action_payload: JSON.stringify({
          to: "equipe@exemplo.com",
          subject: "Novo registro",
          body: "Um novo registro chegou.",
        }),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const now = new Date().toISOString();
    const fillerValues = Array.from({ length: ACTION_RUNS_PER_ORG_PER_MINUTE }, () => ({
      organization_id: orgId,
      rule_id: rule.id,
      entity_type: "company",
      entity_id: companyId,
      trigger_event: "company.created",
      idempotency_key: `${rule.id}:company:${companyId}:registro_criado::teto-email-${randomUUID()}`,
      status: "concluido" as const,
      started_at: now,
      finished_at: now,
    }));
    await migratorDb.insertInto("automation_runs").values(fillerValues).execute();

    const run = await migratorDb
      .insertInto("automation_runs")
      .values({
        organization_id: orgId,
        rule_id: rule.id,
        entity_type: "company",
        entity_id: companyId,
        trigger_event: "company.created",
        idempotency_key: `${rule.id}:company:${companyId}:registro_criado::teto-email-excedente-${randomUUID()}`,
        status: "pendente",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const result = await runAutomationSweep(db);
    expect(result.deferred).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBe(0);

    const updated = await migratorDb
      .selectFrom("automation_runs")
      .select(["status", "error", "defer_reason", "started_at"])
      .where("id", "=", run.id)
      .executeTakeFirstOrThrow();
    expect(updated.status).toBe("pendente");
    expect(updated.started_at).toBeNull();
    expect(updated.error).toBeNull();
    expect(updated.defer_reason).toMatch(/limite/i);
  });

  it("enviar_email: sem conexão de e-mail configurada na organização → run falhou com motivo claro", async () => {
    const { orgId, companyId } = await seedOrgAndCompany("qaf3-sweep-email-sem-conexao");

    const rule = await migratorDb
      .insertInto("automation_rules")
      .values({
        organization_id: orgId,
        name: "E-mail de teste (sem conexão)",
        entity_type: "company",
        trigger_type: "registro_criado",
        action_type: "enviar_email",
        action_payload: JSON.stringify({
          to: "equipe@exemplo.com",
          subject: "Novo registro",
          body: "Um novo registro chegou.",
        }),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const run = await migratorDb
      .insertInto("automation_runs")
      .values({
        organization_id: orgId,
        rule_id: rule.id,
        entity_type: "company",
        entity_id: companyId,
        trigger_event: "company.created",
        idempotency_key: `${rule.id}:company:${companyId}:registro_criado::email-sem-conexao-${randomUUID()}`,
        status: "pendente",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    await runAutomationSweep(db);

    const updated = await migratorDb
      .selectFrom("automation_runs")
      .select(["status", "error"])
      .where("id", "=", run.id)
      .executeTakeFirstOrThrow();
    expect(updated.status).toBe("falhou");
    expect(updated.error).toMatch(/nenhuma conexão de e-mail configurada/i);
  });

  it("enviar_email: host SMTP interno/loopback é recusado pelo host-guard → run falhou com motivo", async () => {
    const { orgId, companyId } = await seedOrgAndCompany("qaf3-sweep-email-host-guard");

    await migratorDb
      .insertInto("integration_custom_email_connections")
      .values({
        organization_id: orgId,
        user_id: null,
        imap_host: "127.0.0.1",
        imap_port: 993,
        imap_use_tls: true,
        smtp_host: "127.0.0.1",
        smtp_port: 465,
        smtp_use_tls: true,
        username: "automacoes@exemplo.com",
        password_encrypted: encryptSecret("senha-smtp-teste"),
        status: "conectado",
      })
      .execute();

    const rule = await migratorDb
      .insertInto("automation_rules")
      .values({
        organization_id: orgId,
        name: "E-mail de teste (host-guard)",
        entity_type: "company",
        trigger_type: "registro_criado",
        action_type: "enviar_email",
        action_payload: JSON.stringify({
          to: "equipe@exemplo.com",
          subject: "Novo registro",
          body: "Um novo registro chegou.",
        }),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const run = await migratorDb
      .insertInto("automation_runs")
      .values({
        organization_id: orgId,
        rule_id: rule.id,
        entity_type: "company",
        entity_id: companyId,
        trigger_event: "company.created",
        idempotency_key: `${rule.id}:company:${companyId}:registro_criado::email-host-guard-${randomUUID()}`,
        status: "pendente",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    await runAutomationSweep(db);

    const updated = await migratorDb
      .selectFrom("automation_runs")
      .select(["status", "error"])
      .where("id", "=", run.id)
      .executeTakeFirstOrThrow();
    expect(updated.status).toBe("falhou");
    expect(updated.error).toMatch(/não permitido/i);
  });
});
