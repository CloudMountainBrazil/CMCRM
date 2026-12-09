import { Kysely, sql } from "kysely";

/**
 * CRM-AUDIT48c (09/12/2026) — a eliminação por titular (`audit_log_subject_purge`, 0149) também
 * apaga as linhas que os gatilhos da 0154 gravam no formato `{old,new}`.
 *
 * Lacuna fechada: as 14 tabelas `iam_*` auditadas pela 0154 têm `entity_id` SINTÉTICO (UUID v5 da
 * chave) ou id aleatório da linha, nunca o id do titular, e o titular aparece em
 * `changes.old|new.local_user_id` / `.external_id`. A 0149 só olhava `changes->>'local_user_id'` e
 * `changes->>'external_id'` no nível de cima (formato das auditorias R02 a R07). Sem este ajuste a
 * linha de `iam_handover_parked`, `iam_refusal_ledger`, `iam_contingency_credential`,
 * `iam_contingency_event`, `iam_event_outbox` e semelhantes sobrava, só com o id do titular trocado
 * por pseudônimo, em vez de sumir.
 *
 * Mudança única: dois critérios novos no WHERE (os mesmos dois campos, dentro de `old` e de `new`).
 * Assinatura, dono, SECURITY DEFINER, `search_path`, GRANTs, o GUC e o gatilho de guarda NÃO mudam:
 * `create or replace` preserva tudo isso. Continua sendo a única forma de apagar o `audit_log` por
 * titular. As tabelas com `user_id` (`user_sessions`, `notifications`...) já eram cobertas por
 * `AUDIT_TABLES_SUBJECT_OWNED`. Reversível: `down()` volta ao corpo da 0149.
 */
async function definir(db: Kysely<unknown>, formaNova: boolean): Promise<void> {
  const extra = formaNova
    ? sql`
               or a.changes->'old'->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
               or a.changes->'new'->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
               or a.changes->'old'->>'external_id' = any(coalesce(p_external_ids, '{}'))
               or a.changes->'new'->>'external_id' = any(coalesce(p_external_ids, '{}'))`
    : sql``;
  await sql`
    create or replace function audit_log_subject_purge(
      p_entity_ids uuid[], p_local_user_ids text[], p_external_ids text[],
      p_subject_ids text[], p_owned_tables text[], p_keep_actions text[]
    ) returns setof text
    language plpgsql
    security definer
    set search_path = pg_catalog, public
    as $$
    begin
      if coalesce(cardinality(p_entity_ids), 0) + coalesce(cardinality(p_local_user_ids), 0)
         + coalesce(cardinality(p_external_ids), 0) = 0 then
        raise exception 'audit_log_subject_purge: sem titular' using errcode = '22023';
      end if;
      perform set_config('cmcrm.audit_retention', 'on', true);
      return query
        delete from audit_log a
        where a.organization_id = current_org_id()
          and (a.entity_id = any(coalesce(p_entity_ids, '{}'))
               or a.changes->>'local_user_id' = any(coalesce(p_local_user_ids, '{}'))
               or a.changes->>'external_id' = any(coalesce(p_external_ids, '{}'))${extra}
               or (a.entity_table = any(coalesce(p_owned_tables, '{}'))
                   and (a.changes->'old'->>'person_id' = any(coalesce(p_subject_ids, '{}'))
                        or a.changes->'new'->>'person_id' = any(coalesce(p_subject_ids, '{}'))
                        or a.changes->'old'->>'user_id' = any(coalesce(p_subject_ids, '{}'))
                        or a.changes->'new'->>'user_id' = any(coalesce(p_subject_ids, '{}')))))
          and a.action <> all(coalesce(p_keep_actions, '{}'))
        returning a.entity_table;
      perform set_config('cmcrm.audit_retention', 'off', true);
    end
    $$
  `.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await definir(db, true);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await definir(db, false);
}
