import { sql, type Kysely } from "kysely";

/**
 * LOTE22. Só acrescenta.
 * - `posse` identifica quem tem o item; `pedido_novo` é o clique feito desde a posse. O resultado
 *   da tentativa é decidido num comando só, olhando os dois.
 * - `vistas` guarda, por worker, até quando vale o que ele viu falhar: o aviso existe enquanto
 *   algum testemunho vale. A regra é a função `cmcrm_falha_de_envio`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`alter table presales_update_sends
    add column posse uuid,
    add column pedido_novo boolean not null default false`);
  await q(`grant update (posse, pedido_novo) on presales_update_sends to cmcrm_app`);

  await q(`alter table presales_envio_falhas add column vistas jsonb not null default '{}'`);
  await q(`grant update (vistas) on presales_envio_falhas to cmcrm_app`);
  // Renovar o testemunho não é ato: a trilha registra o aviso que nasce e o que sai.
  await q(`drop trigger audit_presales_envio_falhas on presales_envio_falhas`);
  await q(`create trigger audit_presales_envio_falhas after insert or delete
    on presales_envio_falhas for each row
    execute function audit_log_capture_ext('', 'organization_id,rotina', 'slim')`);

  /* p_validade em segundos: o worker viu falhar. Nulo: para este worker está tudo certo. */
  await q(`create function cmcrm_falha_de_envio(p_org uuid, p_rotina text, p_worker text,
      p_validade integer)
    returns void language plpgsql set search_path = public, pg_temp as $f$
    begin
      if p_validade is not null then
        insert into presales_envio_falhas as f (organization_id, rotina, vistas)
        values (p_org, p_rotina,
          jsonb_build_object(p_worker, now() + make_interval(secs => p_validade)))
        on conflict (organization_id, rotina) do update set vistas = f.vistas || excluded.vistas;
        return;
      end if;
      update presales_envio_falhas set vistas = vistas - p_worker
       where organization_id = p_org and rotina = p_rotina;
      delete from presales_envio_falhas f
       where f.organization_id = p_org and f.rotina = p_rotina
         and not exists (select 1 from jsonb_each_text(f.vistas) v
           where v.value::timestamptz > now());
    end $f$`);
  await q(`revoke all on function cmcrm_falha_de_envio(uuid, text, text, integer) from public`);
  await q(`grant execute on function cmcrm_falha_de_envio(uuid, text, text, integer) to cmcrm_app`);

  /* O ato repetido marca o item aberto, mesmo em posse: não nasce um segundo envio. A lista de
     verticais é a exceção: a que está no ar leva o conteúdo velho, então nasce outra. */
  await q(
    filaCom(
      `pedido_novo = true, `,
      `(p_kind <> 'verticais' or locked_until is null
           or locked_until < now())`,
    ),
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(filaCom("", `(locked_until is null or locked_until < now())`));
  await q(`drop function cmcrm_falha_de_envio(uuid, text, text, integer)`);
  await q(`drop trigger audit_presales_envio_falhas on presales_envio_falhas`);
  await q(`create trigger audit_presales_envio_falhas after insert or update or delete
    on presales_envio_falhas for each row
    execute function audit_log_capture_ext('', 'organization_id,rotina', 'slim')`);
  await q(`alter table presales_envio_falhas drop column vistas`);
  await q(`alter table presales_update_sends drop column posse, drop column pedido_novo`);
}

function filaCom(marca: string, condicao: string): string {
  return `create or replace function cmcrm_fila_cmpcp(p_org uuid, p_kind text, p_ref uuid,
      p_grupo text, p_demand uuid, p_opp uuid, p_body jsonb)
    returns void language plpgsql security definer set search_path = public, pg_temp as $f$
    begin
      update presales_update_sends
         set ${marca}stopped_at = null, send_error = null, attempts = 0,
             falhas_de_leitura = 0, next_attempt_at = now()
       where organization_id = p_org and kind = p_kind and ref_id = p_ref and done_at is null
         and ${condicao};
      if not found then
        insert into presales_update_sends (organization_id, kind, ref_id, grupo, demand_id,
          opportunity_id, body, idempotency_key, sent_at, refused)
        values (p_org, p_kind, p_ref, p_grupo, p_demand, p_opp, p_body,
          p_kind || ':' || p_ref || ':' || gen_random_uuid(), now(), true);
      end if;
    end $f$`;
}
