import { Kysely, sql } from "kysely";

/**
 * AUD13 (03/12/2026) — compensa a perda de imutabilidade que a 0140 trouxe ao `audit_log`.
 *
 * A 0140 deu `UPDATE (changes)` a `cmcrm_retention` para a purga do titular anonimizar a trilha de
 * negócio. A garantia por privilégio ficou larga demais: o GRANT por coluna limita a role de
 * retenção, mas qualquer outra role com UPDATE (o dono das tabelas, um superusuário, um GRANT
 * futuro) reescreveria o ledger sem deixar rastro. Esta migration fecha isso dentro do banco, por
 * trigger BEFORE UPDATE, que vale também para quem tem BYPASSRLS:
 *
 * 1. só `cmcrm_retention` altera linha do `audit_log`;
 * 2. e só a coluna `changes`: ator, data, entidade, ação, organização, id e correlação ficam como
 *    estão (`to_jsonb(new) - 'changes'` tem de ser igual a `to_jsonb(old) - 'changes'`).
 *
 * Exceção única e estreita: a FK `actor_user_id -> users ON DELETE SET NULL` (0013) faz o próprio
 * Postgres dar UPDATE na linha quando um usuário é apagado (sai o id, nada mais). Esse UPDATE roda
 * dentro de um trigger de integridade referencial (profundidade > 1) e só passa se a ÚNICA mudança
 * for `actor_user_id` de preenchido para nulo. Sem essa exceção apagar um usuário (ou uma
 * organização, que apaga os usuários) quebraria.
 *
 * Não valida que a mudança em `changes` só trocou ids por uuid: o formato do pseudônimo não é
 * distinguível de um id real sem a tabela de correspondência, que de propósito não existe.
 *
 * Reversível: o `down()` remove o trigger e a função.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function audit_log_guard_update() returns trigger
    language plpgsql
    set search_path = pg_catalog, public
    as $$
    begin
      if pg_trigger_depth() > 1
         and old.actor_user_id is not null and new.actor_user_id is null
         and (to_jsonb(new) - 'actor_user_id') = (to_jsonb(old) - 'actor_user_id') then
        return new;
      end if;
      if current_user <> 'cmcrm_retention' then
        raise exception 'audit_log e imutavel: UPDATE so pela role cmcrm_retention (role atual: %)', current_user
          using errcode = '42501';
      end if;
      if (to_jsonb(new) - 'changes') is distinct from (to_jsonb(old) - 'changes') then
        raise exception 'audit_log: a retencao so pode alterar a coluna changes'
          using errcode = '42501';
      end if;
      return new;
    end
    $$
  `.execute(db);
  await sql`
    create trigger audit_log_guard_update before update on audit_log
    for each row execute function audit_log_guard_update()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_log_guard_update on audit_log`.execute(db);
  await sql`drop function if exists audit_log_guard_update()`.execute(db);
}
