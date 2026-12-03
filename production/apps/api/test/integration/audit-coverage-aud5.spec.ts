import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import {
  AuditEventService,
  sanitizarDetalhes,
} from "../../src/modules/audit/audit-event.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * AUD5 (03/12/2026) — fecha a seção 5 do AUD1. Prova duas coisas:
 * 1) as tabelas de configuração/credencial agora deixam linha em `audit_log` (ator, tenant, ação,
 *    alvo) e NUNCA copiam segredo para ela (migration 0138);
 * 2) o registro explícito (`AuditEventService`) grava ator/tenant/ação/alvo e descarta chave de
 *    nome sensível.
 * Escrita via `cmcrm_migrator` + GUC do ator (o trigger dispara independente de RLS), mesmo padrão
 * de `audit-trail-hash-redaction.spec.ts`.
 */
const TABELAS_COM_TRIGGER = [
  "password_policies",
  "pipelines",
  "stages",
  "custom_field_definitions",
  "custom_field_options",
  "automation_rules",
  "company_products",
  "opportunity_products",
  "opportunity_stakeholders",
  "integration_custom_email_connections",
  "integration_calendar_connections",
  "organizations",
];

describe("AUD5: triggers de auditoria das tabelas de configuração e credencial", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("aud5-trigger");
    user = await createSyntheticUser(org, "ator@aud5-trigger.test");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("cada tabela da lista tem trigger audit_log_capture* anexado", async () => {
    const r = await sql<{ tabela: string }>`
      select c.relname as tabela
        from pg_trigger t join pg_class c on c.oid = t.tgrelid
       where not t.tgisinternal and t.tgfoid::regproc::text like 'audit_log_capture%'
         and c.relname = any(${TABELAS_COM_TRIGGER})`.execute(getMigratorDb());
    expect(new Set(r.rows.map((x) => x.tabela))).toEqual(new Set(TABELAS_COM_TRIGGER));
  });

  it("pipelines e stages: criação e mudança gravam org, ator, ação e alvo", async () => {
    const { pipelineId, stageId } = await createSyntheticPipelineStage(org);
    await getMigratorDb()
      .transaction()
      .execute(async (trx) => {
        await sql`select set_config('app.current_actor_user_id', ${user.id}, true)`.execute(trx);
        await trx
          .updateTable("pipelines")
          .set({ name: "Renomeado" })
          .where("id", "=", pipelineId)
          .execute();
        await trx
          .updateTable("stages")
          .set({ name: "Etapa nova" })
          .where("id", "=", stageId)
          .execute();
      });
    const linhas = await getMigratorDb()
      .selectFrom("audit_log")
      .select(["action", "entity_table", "entity_id", "actor_user_id", "organization_id"])
      .where("organization_id", "=", org.id)
      .where("entity_table", "in", ["pipelines", "stages"])
      .where("action", "=", "update")
      .execute();
    expect(linhas).toHaveLength(2);
    const alvo = Object.fromEntries(linhas.map((l) => [l.entity_table, l.entity_id]));
    expect(alvo).toEqual({ pipelines: pipelineId, stages: stageId });
    for (const l of linhas) expect(l.actor_user_id).toBe(user.id);
  });

  it("password_policies: mudança da política deixa linha com o ator", async () => {
    await getMigratorDb()
      .transaction()
      .execute(async (trx) => {
        await sql`select set_config('app.current_actor_user_id', ${user.id}, true)`.execute(trx);
        await trx
          .insertInto("password_policies")
          .values({ organization_id: org.id, comprimento_minimo: 14 })
          .execute();
      });
    const l = await getMigratorDb()
      .selectFrom("audit_log")
      .select(["action", "actor_user_id"])
      .where("organization_id", "=", org.id)
      .where("entity_table", "=", "password_policies")
      .executeTakeFirstOrThrow();
    expect(l).toEqual({ action: "insert", actor_user_id: user.id });
  });

  it("e-mail próprio e agenda: a senha IMAP e os tokens OAuth NÃO vão para o audit_log", async () => {
    const senha = "senha-imap-que-nunca-pode-aparecer";
    const token = "token-oauth-que-nunca-pode-aparecer";
    await getMigratorDb()
      .insertInto("integration_custom_email_connections")
      .values({
        organization_id: org.id,
        user_id: user.id,
        imap_host: "imap.teste.invalid",
        imap_port: 993,
        smtp_host: "smtp.teste.invalid",
        smtp_port: 587,
        username: "u@teste.invalid",
        password_encrypted: senha,
      })
      .execute();
    await getMigratorDb()
      .insertInto("integration_calendar_connections")
      .values({
        organization_id: org.id,
        user_id: user.id,
        access_token_encrypted: token,
        refresh_token_encrypted: token,
        oauth_state: token,
      })
      .execute();
    const linhas = await getMigratorDb()
      .selectFrom("audit_log")
      .select(["entity_table", "changes"])
      .where("organization_id", "=", org.id)
      .where("entity_table", "in", [
        "integration_custom_email_connections",
        "integration_calendar_connections",
      ])
      .execute();
    expect(linhas).toHaveLength(2);
    const texto = JSON.stringify(linhas);
    expect(texto).not.toContain(senha);
    expect(texto).not.toContain(token);
    // A auditoria continua útil: um campo não sensível segue na fotografia.
    expect(JSON.stringify(linhas[0]!.changes)).toMatch(/imap\.teste\.invalid|user_id/);
  });

  it("automation_rules: a regra é auditada, o segredo cifrado do webhook NÃO", async () => {
    const cifrado = "ciphertext-hmac-que-nunca-pode-aparecer";
    const regra = await getMigratorDb()
      .insertInto("automation_rules")
      .values({
        organization_id: org.id,
        name: "Avisa ERP",
        entity_type: "company",
        trigger_type: "registro_criado",
        action_type: "chamar_webhook",
        action_payload: JSON.stringify({
          url: "https://erp.teste.invalid/hook",
          secretEncrypted: cifrado,
        }),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const l = await getMigratorDb()
      .selectFrom("audit_log")
      .select("changes")
      .where("organization_id", "=", org.id)
      .where("entity_table", "=", "automation_rules")
      .where("entity_id", "=", regra.id)
      .executeTakeFirstOrThrow();
    const texto = JSON.stringify(l.changes);
    expect(texto).not.toContain(cifrado);
    expect(texto).toContain("erp.teste.invalid");
  });

  it("organizations: mudança de configuração grava; só contador de IA não grava", async () => {
    const db = getMigratorDb();
    const contar = async () =>
      Number(
        (
          await db
            .selectFrom("audit_log")
            .select((eb) => eb.fn.countAll<string>().as("n"))
            .where("organization_id", "=", org.id)
            .where("entity_table", "=", "organizations")
            .executeTakeFirstOrThrow()
        ).n,
      );
    const antes = await contar();
    await db
      .updateTable("organizations")
      .set({ ai_current_month_usage_usd: "1.25", ai_current_month_key: "2026-12" })
      .where("id", "=", org.id)
      .execute();
    expect(await contar()).toBe(antes);
    await db.transaction().execute(async (trx) => {
      await sql`select set_config('app.current_actor_user_id', ${user.id}, true)`.execute(trx);
      await trx
        .updateTable("organizations")
        .set({ timezone: "America/Manaus" })
        .where("id", "=", org.id)
        .execute();
    });
    expect(await contar()).toBe(antes + 1);
    const l = await db
      .selectFrom("audit_log")
      .select(["actor_user_id", "entity_id", "changes"])
      .where("organization_id", "=", org.id)
      .where("entity_table", "=", "organizations")
      .orderBy("created_at", "desc")
      .executeTakeFirstOrThrow();
    expect(l.actor_user_id).toBe(user.id);
    expect(l.entity_id).toBe(org.id);
    expect(JSON.stringify(l.changes)).not.toContain("ai_current_month_usage_usd");
  });
});

describe("AUD5: AuditEventService (registro explícito)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("aud5-evento");
    user = await createSyntheticUser(org, "ator@aud5-evento.test");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("grava tenant, ator, ação, alvo e correlação — e descarta chave sensível", async () => {
    const servico = new AuditEventService(getAppDb());
    await servico.registrar(
      { organizationId: org.id, actorUserId: user.id, requestId: "req-1", traceId: "trace-1" },
      {
        action: "privacy.export",
        entityTable: "organizations",
        entityId: org.id,
        detalhes: { rota: "GET /privacy/export", senha: "x", refreshToken: "y", apiKey: "z" },
      },
      { obrigatorio: true },
    );
    const l = await getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("action", "=", "privacy.export")
      .executeTakeFirstOrThrow();
    expect(l.actor_user_id).toBe(user.id);
    expect(l.entity_table).toBe("organizations");
    expect(l.entity_id).toBe(org.id);
    expect(l.request_id).toBe("req-1");
    expect(l.trace_id).toBe("trace-1");
    expect(l.changes).toEqual({ evento: { rota: "GET /privacy/export" } });
  });

  it("obrigatório propaga a falha; não obrigatório engole (login não cai por auditoria)", async () => {
    const servico = new AuditEventService(getAppDb());
    const semOrg = { organizationId: "00000000-0000-0000-0000-000000000000" };
    const evento = { action: "x", entityTable: "users", entityId: "not-a-uuid" };
    await expect(servico.registrar(semOrg, evento, { obrigatorio: true })).rejects.toThrow();
    await expect(servico.registrar(semOrg, evento)).resolves.toBeUndefined();
  });

  it("sanitizarDetalhes: só escalar, sem chave de segredo, texto truncado", () => {
    const r = sanitizarDetalhes({
      ip: "ip-de-teste",
      ok: true,
      n: 3,
      nulo: null,
      password: "a",
      access_token: "b",
      authorization: "c",
      corpo: "d",
      longo: "x".repeat(500),
    });
    expect(Object.keys(r).sort()).toEqual(["ip", "longo", "n", "nulo", "ok"]);
    expect(r.longo).toHaveLength(200);
  });
});
