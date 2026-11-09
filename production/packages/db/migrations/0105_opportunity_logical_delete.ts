import { sql, type Kysely } from "kysely";

/**
 * CMCRM QA F2 (D-EXCLUIR-OPORTUNIDADE, decisão do dono, 08/11/2026): "Pipeline e etapa não
 * podem ser excluídos (só 'Desativar')" levou à pergunta simétrica para oportunidade — o
 * dono decidiu que oportunidade PODE ser excluída, mas só de forma LÓGICA (nunca `DELETE`
 * físico), só pelo Administrador da Organização, e só enquanto `status = 'aberta'` (ganha/
 * perdida não se desfazem). `deleted_at` nulo é o estado normal; a exclusão grava o instante
 * e a linha permanece no banco — some das telas e dos relatórios/agregados porque
 * `OpportunitiesService` passa a filtrar `deleted_at is null` em toda leitura (nunca via RLS:
 * a auditoria em `audit_log`, já capturada pelo trigger genérico `audit_opportunities`
 * (migration 0013) a cada UPDATE, precisa continuar vendo a linha).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("opportunities")
    .addColumn("deleted_at", "timestamptz", (c) => c.defaultTo(null))
    .execute();

  // Recorte de leitura rápido: a maioria das consultas filtra `deleted_at is null` — índice
  // parcial custa quase nada (a esmagadora maioria das linhas tem `deleted_at` nulo hoje) e
  // evita que a exclusão lógica vire scan sequencial conforme a tabela cresce.
  await sql`
    create index opportunities_not_deleted_idx on opportunities (organization_id)
    where deleted_at is null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists opportunities_not_deleted_idx`.execute(db);
  await db.schema.alterTable("opportunities").dropColumn("deleted_at").execute();
}
