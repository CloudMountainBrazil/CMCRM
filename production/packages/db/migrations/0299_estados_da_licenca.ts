import { sql, type Kysely } from "kysely";

/**
 * LOTE14 (REVISAO-11).
 *
 * A1: bloqueio gravado por versão anterior, já vencido (ou nunca verificado) na hora de atualizar,
 * NÃO volta sozinho: fica aguardando a primeira licença assinada que o confirme, com registro na
 * trilha. Bloqueio dentro da validade segue valendo.
 * M1: guarda quando o faturamento chegou sem assinatura e foi descartado.
 */
const POLITICAS = [
  ["organizations", "select", "using (true)"],
  ["audit_log", "insert", "with check (true)"],
] as const;

/** Exportada para o teste. As políticas valem só dentro da transação da migração. */
export async function suspenderBloqueiosVencidos(db: Kysely<unknown>): Promise<void> {
  for (const [tabela, comando, regra] of POLITICAS) {
    await sql
      .raw(
        `create policy ${tabela}_migration_0299 on ${tabela} for ${comando} to current_user ${regra}`,
      )
      .execute(db);
  }
  await sql`
    with suspenso as (
      update platform_installation_status
         set block_awaiting_confirmation_since = now()
       where block_mode is not null
         and block_awaiting_confirmation_since is null
         and not (license_verified is true
                  and (license_valid_until is null or license_valid_until >= now()))
      returning block_mode
    )
    insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
    select o.id, null, 'platform.license.block_awaiting_confirmation', 'platform_installation_status',
           gen_random_uuid(), jsonb_build_object('evento', jsonb_build_object('blockMode', s.block_mode))
      from organizations o cross join suspenso s`.execute(db);
  for (const [tabela] of POLITICAS) {
    await sql.raw(`drop policy ${tabela}_migration_0299 on ${tabela}`).execute(db);
  }
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table platform_installation_status
    add column block_awaiting_confirmation_since timestamptz,
    add column ia_kb_billing_refused_at timestamptz`.execute(db);
  await suspenderBloqueiosVencidos(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table platform_installation_status
    drop column block_awaiting_confirmation_since,
    drop column ia_kb_billing_refused_at`.execute(db);
}
