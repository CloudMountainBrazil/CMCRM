import { sql, type Kysely } from "kysely";

/**
 * R11-03: versão da chave que cifrou o texto da conversa (nula = gravado antes da cifra).
 * R5-03: o pedido de acesso ou portabilidade passa a aceitar usuário como titular.
 * Só acrescenta. A volta recusa quando há dado que ela deixaria ilegível ou inválido.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table opportunity_messages add column cifra_chave text`.execute(db);
  await sql`alter table opportunity_message_threads add column cifra_chave text`.execute(db);
  await sql`alter table data_subject_requests drop constraint data_subject_requests_subject_check, add constraint data_subject_requests_subject_check check (subject_type in ('pessoa', 'lead', 'usuario')) not valid`.execute(
    db,
  );
  await sql`alter table data_subject_requests validate constraint data_subject_requests_subject_check`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  const r = await sql<{ n: string }>`
    select ((select count(*) from opportunity_messages where cifra_chave is not null)
      + (select count(*) from opportunity_message_threads where cifra_chave is not null)
      + (select count(*) from data_subject_requests where subject_type = 'usuario'))::text as n
  `.execute(db);
  if (Number(r.rows[0]?.n) > 0) {
    throw new Error(
      "0200 não volta: há mensagens cifradas ou pedidos de usuário. Restaure o código com a cifra.",
    );
  }
  await sql`alter table data_subject_requests drop constraint data_subject_requests_subject_check, add constraint data_subject_requests_subject_check check (subject_type in ('pessoa', 'lead')) not valid`.execute(
    db,
  );
  await sql`alter table data_subject_requests validate constraint data_subject_requests_subject_check`.execute(
    db,
  );
  await sql`alter table opportunity_message_threads drop column cifra_chave`.execute(db);
  await sql`alter table opportunity_messages drop column cifra_chave`.execute(db);
}
