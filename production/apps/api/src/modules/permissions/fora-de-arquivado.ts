import { sql } from "kysely";

/**
 * Arquivado (ou excluído) não aparece em lista nem aviso de quem trabalha: a tarefa de uma empresa
 * arquivada, ou de um negócio excluído, seguia cobrando a pessoa.
 */
export const tarefaForaDeArquivado = sql<boolean>`(
  not exists (
    select 1 from opportunities o
     where o.id = tasks.opportunity_id and o.deleted_at is not null
  )
  and not exists (
    select 1 from companies c
     where c.archived_at is not null
       and c.id = coalesce(
         tasks.company_id,
         (select o.company_id from opportunities o where o.id = tasks.opportunity_id)
       )
  )
)`;

/** O mesmo para o sino: o aviso continua gravado, só deixa de ser mostrado e contado. */
export const avisoForaDeArquivado = sql<boolean>`(
  not exists (
    select 1 from tasks t
     left join opportunities o on o.id = t.opportunity_id
     left join companies c on c.id = coalesce(t.company_id, o.company_id)
     where notifications.source_table = 'tasks' and t.id::text = notifications.source_id::text
       and (t.archived_at is not null or o.deleted_at is not null or c.archived_at is not null)
  )
  and not exists (
    select 1 from opportunities o
     join companies c on c.id = o.company_id
     where notifications.route like '/app/opportunities/' || o.id::text || '%'
       and (o.deleted_at is not null or c.archived_at is not null)
  )
)`;
