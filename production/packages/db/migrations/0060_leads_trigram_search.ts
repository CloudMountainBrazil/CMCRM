import { sql, type Kysely } from "kysely";

/**
 * Fase 7 do doc 14 — busca global (⌘K real). `leads` é a única das 4 entidades cobertas pela
 * busca que NÃO ganha `search_vector` nesta migration — decisão registrada aqui, não
 * silenciosa: um lead não tem um campo de nome estável (`contact_name` é opcional, muitos leads
 * chegam só com `channel_handle` — telefone/e-mail/handle do canal de origem) e o texto livre
 * relevante (`message`) é curto e melhor coberto por trigram simples do que por um vetor FTS
 * ponderado por coluna (que companies/people/opportunities/economic_groups têm porque têm nome
 * comercial estável + campos secundários estruturados para os pesos B/C). Adicionar
 * `search_vector` aqui replicaria o padrão sem ganho real de qualidade de busca.
 *
 * Em vez disso: dois índices trigram (mesmo `f_unaccent(...) gin_trgm_ops` já usado por
 * `companies_name_trgm_idx`/`opportunities_name_trgm_idx`, migration 0004/0005 — `pg_trgm` e
 * `f_unaccent` já existem, nenhuma extensão nova) sobre `contact_name` e `channel_handle`, para
 * o operador `%` do `SearchService` não fazer sequential scan.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create index leads_contact_name_trgm_idx on leads using gin (f_unaccent(coalesce(contact_name, '')) gin_trgm_ops)`.execute(
    db,
  );
  await sql`create index leads_channel_handle_trgm_idx on leads using gin (f_unaccent(channel_handle) gin_trgm_ops)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists leads_channel_handle_trgm_idx`.execute(db);
  await sql`drop index if exists leads_contact_name_trgm_idx`.execute(db);
}
