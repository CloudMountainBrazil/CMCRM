import { Kysely } from "kysely";

/**
 * Fase 13 (doc 12 §3, reescopada pelo Tema 3 da Fase 14): agente de IA reativo a mensagem
 * inbound. O agente `comunicacao` passa a propor ações reais (`draft_communication_reply`)
 * tendo uma EMPRESA como alvo (nunca lead/oportunidade, já que `communications` só liga a
 * `company_id`) — `approvals` ainda não sabia associar uma aprovação a uma empresa
 * (só `related_opportunity_id`/`related_proposal_id`/`related_lead_id` existiam, migrations
 * 0011/0012). Mesmo padrão das colunas irmãs (`onDelete("cascade")` — sem a empresa/lead/
 * oportunidade real, a aprovação também deixa de fazer sentido).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("approvals")
    .addColumn("related_company_id", "uuid", (c) =>
      c.references("companies.id").onDelete("cascade"),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("approvals").dropColumn("related_company_id").execute();
}
