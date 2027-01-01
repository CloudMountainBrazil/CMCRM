import { sql, type Kysely } from "kysely";

/**
 * LOTE21: repetir o ato reabre o item da fila também com a contagem de leituras zerada. Só troca
 * a função (mesma assinatura, mesmas permissões). A volta repõe a da 0303.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql.raw(`set local lock_timeout = '5s'`).execute(db);
  await sql
    .raw(
      `create or replace function cmcrm_fila_cmpcp(p_org uuid, p_kind text, p_ref uuid, p_grupo text,
      p_demand uuid, p_opp uuid, p_body jsonb)
    returns void language plpgsql security definer set search_path = public, pg_temp as $f$
    begin
      update presales_update_sends
         set stopped_at = null, send_error = null, attempts = 0,
             falhas_de_leitura = 0, next_attempt_at = now()
       where organization_id = p_org and kind = p_kind and ref_id = p_ref and done_at is null
         and (locked_until is null or locked_until < now());
      if not found then
        insert into presales_update_sends (organization_id, kind, ref_id, grupo, demand_id,
          opportunity_id, body, idempotency_key, sent_at, refused)
        values (p_org, p_kind, p_ref, p_grupo, p_demand, p_opp, p_body,
          p_kind || ':' || p_ref || ':' || gen_random_uuid(), now(), true);
      end if;
    end $f$`,
    )
    .execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql.raw(`set local lock_timeout = '5s'`).execute(db);
  await sql
    .raw(
      `create or replace function cmcrm_fila_cmpcp(p_org uuid, p_kind text, p_ref uuid, p_grupo text,
      p_demand uuid, p_opp uuid, p_body jsonb)
    returns void language plpgsql security definer set search_path = public, pg_temp as $f$
    begin
      update presales_update_sends
         set stopped_at = null, send_error = null, attempts = 0, next_attempt_at = now()
       where organization_id = p_org and kind = p_kind and ref_id = p_ref and done_at is null
         and (locked_until is null or locked_until < now());
      if not found then
        insert into presales_update_sends (organization_id, kind, ref_id, grupo, demand_id,
          opportunity_id, body, idempotency_key, sent_at, refused)
        values (p_org, p_kind, p_ref, p_grupo, p_demand, p_opp, p_body,
          p_kind || ':' || p_ref || ':' || gen_random_uuid(), now(), true);
      end if;
    end $f$`,
    )
    .execute(db);
}
