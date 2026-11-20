import { sql, type Kysely } from "kysely";

/**
 * F4 do CMIaM, C7 — liberação local do servidor (doc 02 §3.4 e §9, D-4: "Sem administrador disponível").
 *
 * `cmiam-contingency grant` roda no servidor, sem sessão de administrador: o autor é o USUÁRIO DO
 * SISTEMA OPERACIONAL, que não é linha de `users`. Por isso:
 *  - `granted_by_local_user_id` passa a aceitar nulo e nasce `granted_by_os_operator` (texto);
 *  - o CHECK `iam_temporary_access_author_check` exige EXATAMENTE um dos dois autores, nunca nenhum
 *    nem os dois (quem libera pela rota segue sendo `users`; quem libera pelo servidor segue o SO);
 *  - `iam_temporary_access_self_check` e o limite por administrador por hora continuam como estavam
 *    (autor nulo: a comparação não se aplica, e o limite conta só quem liberou pela rota).
 *
 * O comando conecta como `cmcrm_iam_admin`, que ganha só o que o comando usa nas duas tabelas: ler e
 * inserir `iam_temporary_access` e inserir `iam_contingency_event` (P06 `grant_issued`). A política de
 * RLS de ambas é por organização e vale para todos os papéis.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table iam_temporary_access alter column granted_by_local_user_id drop not null`.execute(
    db,
  );
  await sql`alter table iam_temporary_access add column granted_by_os_operator text`.execute(db);
  await sql`alter table iam_temporary_access add constraint iam_temporary_access_author_check
    check (num_nonnulls(granted_by_local_user_id, granted_by_os_operator) = 1
           and (granted_by_os_operator is null or char_length(granted_by_os_operator) between 1 and 64))`.execute(
    db,
  );
  await sql`grant select, insert on iam_temporary_access to cmcrm_iam_admin`.execute(db);
  await sql`grant select, insert on iam_contingency_event to cmcrm_iam_admin`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`revoke select, insert on iam_contingency_event from cmcrm_iam_admin`.execute(db);
  await sql`revoke select, insert on iam_temporary_access from cmcrm_iam_admin`.execute(db);
  await sql`delete from iam_temporary_access where granted_by_local_user_id is null`.execute(db);
  await sql`alter table iam_temporary_access drop constraint if exists iam_temporary_access_author_check`.execute(
    db,
  );
  await sql`alter table iam_temporary_access drop column if exists granted_by_os_operator`.execute(
    db,
  );
  await sql`alter table iam_temporary_access alter column granted_by_local_user_id set not null`.execute(
    db,
  );
}
