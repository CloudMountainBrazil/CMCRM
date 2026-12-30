import { sql, type Kysely } from "kysely";

/**
 * R1-02, ordem do dono de 30/12/2026: apaga a senha gravada das caixas de e-mail pessoais
 * (`user_id` preenchido), que ficaram sem uso com o fim da caixa pessoal. Só a senha: a linha, as
 * mensagens, o histórico e a trilha ficam, e o servidor de envio da organização (`user_id` nulo)
 * não é tocado. A quantidade por organização vai à trilha na mesma transação, sem valor nem
 * endereço. Rodar de novo não encontra nada e não grava nada.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  // A política de leitura do agendador (0017) lista as organizações, só nesta transação.
  await sql`select set_config('app.is_scheduler', 'true', true)`.execute(db);
  const { rows } = await sql<{ organizationId: string }>`
    select distinct organization_id as "organizationId" from integration_custom_email_connections
    where user_id is not null and password_encrypted <> ''
  `.execute(db);
  await sql`select set_config('app.is_scheduler', 'false', true)`.execute(db);

  for (const { organizationId } of rows) {
    await sql`select set_config('app.current_org_id', ${organizationId}, true)`.execute(db);
    // Uma instrução só: a contagem da trilha é a das linhas que este update alterou.
    await sql`
      with apagadas as (
        update integration_custom_email_connections set password_encrypted = ''
        where organization_id = ${organizationId}::uuid
          and user_id is not null and password_encrypted <> ''
        returning 1
      )
      insert into audit_log (organization_id, action, entity_table, entity_id, changes, actor_service)
      select ${organizationId}::uuid, 'privacy.mailbox_password_erased',
        'integration_custom_email_connections', ${organizationId}::uuid,
        jsonb_build_object('quantidade', count(*)), 'migracao-0212'
      from apagadas
      having count(*) > 0
    `.execute(db);
  }
  // As migrations pendentes correm na mesma transação: não deixar a organização escolhida.
  await sql`select set_config('app.current_org_id', '', true)`.execute(db);
}

/** Senha apagada não volta. */
export async function down(): Promise<void> {}
