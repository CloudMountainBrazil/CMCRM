import { sql, type Kysely } from "kysely";

/**
 * D-ARQUIVAR — índice parcial `WHERE archived_at IS NULL` só nas 4 tabelas de maior volume
 * esperado entre as 9 (companies, people, leads, tasks — mapeado em
 * `/tmp/f3-cmcrm1b-a.txt` item 5); as outras 5 (meetings, economic_groups, documents,
 * proposals, activities) não ganham índice dedicado por não terem volume comparável, mesmo
 * critério já usado para `ai_knowledge_entries` não ter índice próprio. Mesmo padrão de
 * `opportunities_not_deleted_idx` (migration 0105): a listagem padrão filtra
 * `archived_at is null` e a esmagadora maioria das linhas tem a coluna nula hoje.
 */
const INDEXED_TABLES = ["companies", "people", "leads", "tasks"] as const;

function indexName(table: string): string {
  return `${table}_not_archived_idx`;
}

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of INDEXED_TABLES) {
    await sql`
      create index ${sql.raw(indexName(table))} on ${sql.raw(table)} (organization_id)
      where archived_at is null
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of INDEXED_TABLES) {
    await sql`drop index if exists ${sql.raw(indexName(table))}`.execute(db);
  }
}
