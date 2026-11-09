import { type Kysely } from "kysely";

/**
 * D-ARQUIVAR (decisão do dono, 09/11/2026, QA F3 CMCRM-059): os 9 cadastros raiz
 * (companies, people, leads, tasks, meetings, economic_groups, documents, proposals,
 * activities) não tinham nenhuma forma de sair de uma listagem sem `DELETE` físico — nenhum
 * dos 9 controllers tem `@Delete(":id")` para o registro raiz (achado CMCRM-059). A decisão
 * do dono é arquivamento LÓGICO, nunca `DELETE` físico, mesmo padrão já usado por
 * `ai_knowledge_entries.archived_at`/`ai_agent_versions.archived_at` (migration 0012) e por
 * `opportunities.deleted_at` (migration 0105) — nulo é o estado normal, arquivar grava o
 * instante e a linha permanece no banco, para histórico/auditoria/exportação LGPD.
 *
 * NUNCA cascata (decisão do dono): esta migration só adiciona a coluna em cada tabela, uma
 * por uma — nenhum trigger de propagação entre as 9.
 */
const ARCHIVABLE_TABLES = [
  "companies",
  "people",
  "leads",
  "tasks",
  "meetings",
  "economic_groups",
  "documents",
  "proposals",
  "activities",
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of ARCHIVABLE_TABLES) {
    await db.schema
      .alterTable(table)
      .addColumn("archived_at", "timestamptz", (c) => c.defaultTo(null))
      .execute();
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ARCHIVABLE_TABLES) {
    await db.schema.alterTable(table).dropColumn("archived_at").execute();
  }
}
