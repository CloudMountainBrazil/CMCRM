import { Kysely, sql } from "kysely";

/**
 * Fase 12 (doc 10 §3): Billing & Platform Operations. Única tabela nova, `platform_installation_status`
 * — snapshot cacheado do heartbeat real contra o CMSaaS (`saasmanager-01`, ADR 0011 §6), consumido
 * pelas telas "Dados e branding"/"Assinatura e contrato" da Administração (doc 07 §2.17) e pelo
 * módulo `billing` (governança de custo de IA centralizada no CMSaaS, `ia_kb_billing`).
 *
 * Decisão de modelagem (não prevista em nenhum ADR, registrada aqui): esta tabela é a PRIMEIRA do
 * projeto SEM `organization_id` e SEM RLS — não por descuido, mas porque o dado que ela guarda não
 * é de um tenant, é da INSTALAÇÃO inteira (1 API key de instalação por deploy, ADR 0011 §5/§6:
 * "instalação → CMSaaS", nunca por organização). No modelo dedicado (ADR 0012, esta fase) há sempre
 * 1 organização por instalação, então a distinção é invisível hoje; documentado aqui para quando o
 * modelo SaaS multi-tenant (doc 10 §2 item 4) precisar decidir se cada organização te'm sua própria
 * instalação/API key (mais provável) ou se compartilham — decisão explicitamente FORA de escopo
 * desta fase, não resolvida aqui.
 *
 * Sempre 1 única linha (`id = 'singleton'`, CHECK real, não apenas convenção) — escrita pela
 * Activity do Temporal (`runCmsaasHeartbeat`, heartbeat real 15-60min) via `APP_DATABASE_URL`
 * (mesmo pool de `cmcrm_app`, sem GUC de tenant/scheduler: não há RLS aqui para satisfazer).
 * Leitura via `GET /platform-operations/status` (qualquer usuário autenticado da organização,
 * dado não sensível — nome/cidade/estado/logo/plano já é o que a tela "Dados e branding" do
 * protótipo sempre mostrou).
 *
 * SEM trigger de auditoria genérico (migration 0013): não é dado editado por um usuário humano
 * (ator sempre seria o scheduler, nunca um `actor_user_id` real) — mesma disciplina de "confirmar,
 * não assumir" já usada na Fase 11 para decidir o escopo do trigger, aplicada aqui na direção
 * oposta (`pipelines`/`stages` ficaram de fora por serem seed raro; esta tabela fica de fora por
 * ser cache de sistema recalculado a cada heartbeat, não histórico que valha a pena versionar).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("platform_installation_status")
    .addColumn("id", "text", (c) => c.primaryKey().defaultTo("singleton"))
    .addColumn("installation_id", "text")
    .addColumn("customer_name", "text")
    .addColumn("customer_city", "text")
    .addColumn("customer_state", "text")
    .addColumn("customer_logo_base64", "text")
    .addColumn("license_status", "text")
    .addColumn("block_mode", "text")
    .addColumn("modules", "jsonb")
    .addColumn("plan_name", "text")
    .addColumn("contract_start_date", "timestamptz")
    .addColumn("contract_end_date", "timestamptz")
    .addColumn("license_issued_at", "timestamptz")
    .addColumn("license_valid_until", "timestamptz")
    .addColumn("license_verified", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("ia_kb_billing", "jsonb")
    .addColumn("last_heartbeat_at", "timestamptz")
    .addColumn("last_heartbeat_ok", "boolean")
    .addColumn("last_heartbeat_error", "text")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table platform_installation_status add constraint platform_installation_status_singleton check (id = 'singleton')`.execute(
    db,
  );

  await sql`grant select, insert, update on platform_installation_status to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("platform_installation_status").execute();
}
