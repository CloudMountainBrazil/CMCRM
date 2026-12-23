import { Kysely, sql } from "kysely";

/**
 * Parecer jurídico, segunda remessa de 22/12/2026, questões 20 e 21; decisões do dono no mesmo dia.
 * A numeração pula 0161–0166 porque elas entram antes, pela F7.
 *
 * 1. IA direta (N013) desligada: apaga a cópia guardada da chave do provedor e o par X25519 que só
 *    servia para recebê-la. Não é trilha de auditoria nem dado do cliente, e o CMSaaS reemite se a
 *    função um dia voltar. O outbox `ai_offline_outbox` NÃO muda: é a prestação de contas do uso
 *    que já aconteceu.
 * 2. Decisores (N014): importar pessoas da Econodata passa a ser desligado por padrão, inclusive
 *    nas instalações existentes. Só o Administrador liga; a mudança é auditada por `audit_organizations`.
 *
 * ## Reversão
 * `down()` remove a coluna. A chave apagada não volta por aqui: viria num envelope novo do CMSaaS.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    update platform_iacache
       set config_status = case when config_status = 'active' then 'revoked' else config_status end,
           config_encrypted = null,
           private_key_encrypted = null,
           public_key_spki = null,
           updated_at = now()
  `.execute(db);
  await sql`
    alter table organizations
      add column enrichment_decision_makers_enabled boolean not null default false
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table organizations drop column enrichment_decision_makers_enabled`.execute(db);
}
