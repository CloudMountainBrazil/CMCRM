import { sql, type Kysely } from "kysely";

/**
 * R10: mensagem técnica com o CMPCP, por demanda.
 *
 * Do lado de cá a linha é a saída persistente: nasce `pendente` e só vira `entregue` com o recibo
 * do destino. Linha antiga fica com `delivery_status` nulo (nunca foi enviada). O que chega tem a
 * identidade do outro lado em `remote_message_id`, única por demanda.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table opportunity_messages
    add column demand_id uuid references presales_demands(id) on delete set null,
    add column delivery_status text,
    add column delivery_error text,
    add column delivered_at timestamptz,
    add column remote_message_id text,
    add column remote_author_id text,
    add column read_at timestamptz,
    add column read_reported_at timestamptz,
    add constraint opportunity_messages_delivery_check
      check (delivery_status in ('pendente', 'entregue', 'falhou')) not valid`.execute(db);
  await sql`alter table opportunity_messages validate constraint opportunity_messages_delivery_check`.execute(
    db,
  );
  await sql`create unique index opportunity_messages_recebida_key
    on opportunity_messages (organization_id, demand_id, remote_message_id)
    where sender_side = 'presales' and remote_message_id is not null`.execute(db);
  await sql`create index opportunity_messages_a_enviar
    on opportunity_messages (organization_id, created_at)
    where delivery_status = 'pendente' or (read_at is not null and read_reported_at is null)`.execute(
    db,
  );
  await sql`alter table platform_presales_pair
    add column demand_messages_supported boolean not null default false`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`do $$begin if exists(select 1 from opportunity_messages where delivery_status is not null or remote_message_id is not null) then raise exception 'Há mensagens enviadas ou recebidas do CMPCP: a volta perderia o estado de entrega.'; end if; end$$`.execute(
    db,
  );
  await sql`alter table platform_presales_pair drop column demand_messages_supported`.execute(db);
  await sql`drop index opportunity_messages_a_enviar`.execute(db);
  await sql`drop index opportunity_messages_recebida_key`.execute(db);
  await sql`alter table opportunity_messages
    drop constraint opportunity_messages_delivery_check,
    drop column demand_id, drop column delivery_status, drop column delivery_error,
    drop column delivered_at, drop column remote_message_id, drop column remote_author_id,
    drop column read_at, drop column read_reported_at`.execute(db);
}
