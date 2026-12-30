import { sql, type Kysely } from "kysely";

/**
 * L6/F06: o texto lido de um arquivo passa a existir sem o índice da IA. Com a IA desligada ou sem
 * saldo o documento continua legível, e uma retomada indexa só o que falta. Se o texto é alterado
 * (ocultação do titular), o índice antigo, derivado do texto anterior, sai junto.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table document_chunks
    alter column embedding drop not null,
    alter column embedding_model drop not null`.execute(db);
  await sql`create function document_chunks_drop_stale_embedding() returns trigger language plpgsql as $$
    begin
      if new.text is distinct from old.text then
        new.embedding := null;
        new.embedding_model := null;
      end if;
      return new;
    end $$`.execute(db);
  await sql`create trigger document_chunks_stale_embedding before update of text on document_chunks
    for each row execute function document_chunks_drop_stale_embedding()`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`drop trigger document_chunks_stale_embedding on document_chunks`.execute(db);
  await sql`drop function document_chunks_drop_stale_embedding()`.execute(db);
  // Trecho sem índice é derivado do arquivo e volta numa nova leitura.
  await sql`delete from document_chunks where embedding is null`.execute(db);
  await sql`alter table document_chunks
    alter column embedding set not null,
    alter column embedding_model set not null`.execute(db);
}
