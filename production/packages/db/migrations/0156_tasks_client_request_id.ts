import { Kysely, sql } from "kysely";

/**
 * CRM-L5 (item 1) — "Criar ação ao vendedor" criava DUAS tarefas: o botão chamava `POST /tasks` a
 * cada clique e a API não tinha como reconhecer o mesmo pedido repetido. Botão desabilitado não
 * basta (reenvio de rede, duplo clique antes do render, segunda aba).
 *
 * ## Entrada -> processo -> saída
 * 1. A tela gera UM `clientRequestId` (UUID) por abertura do diálogo e o manda em `POST /tasks`.
 * 2. A API grava a tarefa com essa chave; o índice único (organização + autor + chave) faz o
 *    segundo pedido igual cair em `ON CONFLICT DO NOTHING`.
 * 3. O segundo pedido devolve a MESMA tarefa já criada; nenhuma linha nova.
 *
 * ## Regras
 * - Nulável: tarefa sem chave (IA, automação, import, todo o histórico) não muda nada; sem backfill.
 * - O índice é parcial (`where client_request_id is not null`): só vale para quem manda a chave.
 * - A chave é do autor: dois usuários com o mesmo UUID não colidem.
 *
 * ## Reversão
 * `down()` remove o índice e a coluna; as tarefas ficam.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table tasks add column client_request_id uuid null`.execute(db);
  await sql`
    create unique index tasks_client_request_uniq
      on tasks (organization_id, created_by_user_id, client_request_id)
      where client_request_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists tasks_client_request_uniq`.execute(db);
  await sql`alter table tasks drop column client_request_id`.execute(db);
}
