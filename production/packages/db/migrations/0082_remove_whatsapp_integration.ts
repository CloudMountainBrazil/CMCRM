import { sql, type Kysely } from "kysely";

/**
 * F5 (mensageria interna Comercial↔PreSales) — remoção COMPLETA da integração WhatsApp Cloud
 * API (decisão do dono do produto, confirmada duas vezes: remoção completa, sem código morto).
 * O pipeline de código (`apps/api/src/modules/communications/whatsapp/`,
 * `communications-webhook.controller.ts`, `infra/temporal/src/integrations/digest-whatsapp.ts`,
 * `ingestWhatsappMessage`/`ingestWhatsappMessageWorkflow`) já foi removido nesta mesma branch —
 * esta migration é a metade de BANCO dessa remoção.
 *
 * Duas mudanças de schema, nenhuma perda de dado de negócio:
 *
 * 1. `organizations.whatsapp_phone_number_id`/`whatsapp_business_account_id` (migration 0007,
 *    ADR 0007 §10.3) — o wiring técnico BYO que o webhook usava para resolver o tenant. Sem
 *    webhook, sem uso. `DROP COLUMN` também remove o índice único parcial
 *    `organizations_whatsapp_phone_number_id_idx` (dependente só desta coluna — Postgres o
 *    derruba junto, sem passo explícito). Note: `communications`/`communication_messages` com
 *    `channel = 'whatsapp'` são histórico e NÃO são tocados aqui — só a config de organização.
 *
 * 2. `today_digest_preferences.digest_channel` (migration 0062) — o canal 'whatsapp' do digest
 *    proativo do Meu Dia também foi descontinuado (`DIGEST_CHANNELS` só aceita "email" desde
 *    então, `save-digest-preferences.dto.ts`). Esta é uma migração de DADO, não só de DDL:
 *    qualquer organização com `digest_channel = 'whatsapp'` passa para `'email'` ANTES de a
 *    constraint mudar — sem isto, a linha ficaria com um valor que a UI não oferece mais e o
 *    backend não aceita mais (a activity `finalizeDigestForUserActivity` passaria a falhar por
 *    designer para qualquer usuário nessa situação). A constraint `..._channel_check` é
 *    recriada para não aceitar 'whatsapp' nunca mais.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- 2. today_digest_preferences: migração de DADO antes da constraint mudar --------------
  await sql`update today_digest_preferences set digest_channel = 'email' where digest_channel = 'whatsapp'`.execute(
    db,
  );
  await sql`alter table today_digest_preferences drop constraint today_digest_preferences_channel_check`.execute(
    db,
  );
  await sql`alter table today_digest_preferences add constraint today_digest_preferences_channel_check check (digest_channel is null or digest_channel in ('email'))`.execute(
    db,
  );

  // --- 1. organizations: colunas do wiring WhatsApp Cloud API --------------------------------
  await db.schema
    .alterTable("organizations")
    .dropColumn("whatsapp_phone_number_id")
    .dropColumn("whatsapp_business_account_id")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Simétrico ao `up`, sem tentar restaurar dado (mesma disciplina das outras migrations do
  // repo): as colunas voltam nullable e vazias, e a constraint volta a aceitar 'whatsapp' — mas
  // nenhuma linha de `today_digest_preferences` volta a ter `digest_channel = 'whatsapp'` (a
  // conversão para 'email' feita no `up` não é revertida, não há como saber quais linhas eram
  // 'whatsapp' originalmente sem um backup fora desta migration).
  await db.schema
    .alterTable("organizations")
    .addColumn("whatsapp_phone_number_id", "text")
    .addColumn("whatsapp_business_account_id", "text")
    .execute();

  await sql`alter table today_digest_preferences drop constraint today_digest_preferences_channel_check`.execute(
    db,
  );
  await sql`alter table today_digest_preferences add constraint today_digest_preferences_channel_check check (digest_channel is null or digest_channel in ('email','whatsapp'))`.execute(
    db,
  );
}
