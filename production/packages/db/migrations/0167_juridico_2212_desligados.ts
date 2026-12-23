import { Kysely, sql } from "kysely";

/**
 * Parecer jurídico, segunda remessa de 22/12/2026, questões 20 e 21; decisões do dono no mesmo dia.
 * A numeração pula 0161–0166 porque elas entram antes, pela F7.
 *
 * 1. IA direta (N013) desligada: marca como revogada a configuração offline. A cópia guardada da
 *    chave do provedor (`config_encrypted`) e o par X25519 (`private_key_encrypted`,
 *    `public_key_spki`) NÃO são apagados: nenhum código os lê, e apagar é decisão do dono
 *    (22/12/2026). O outbox `ai_offline_outbox` NÃO muda: é a prestação de contas do uso que já
 *    aconteceu.
 * 2. Decisores (N014): importar pessoas da Econodata passa a ser desligado por padrão, inclusive
 *    nas instalações existentes. Só o Administrador liga; a mudança é auditada por `audit_organizations`.
 *
 * ## Reversão
 * `down()` remove a coluna. O estado `revoked` fica.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    update platform_iacache
       set config_status = 'revoked',
           updated_at = now()
     where config_status = 'active'
  `.execute(db);
  await sql`
    alter table organizations
      add column enrichment_decision_makers_enabled boolean not null default false
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table organizations drop column enrichment_decision_makers_enabled`.execute(db);
}
