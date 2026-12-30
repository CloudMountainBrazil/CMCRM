import { sql, type Kysely } from "kysely";

/**
 * Etapa 2 da correção (30/12/2026), só acréscimo: o anexo pode nascer no lead (R4-3-008) e o par
 * com o CMPCP guarda se ele aceita limpar campo (`opportunity_clear`, R2-03).
 * A 0187 já cria `documents.lead_id`; aqui fica o `if not exists`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table documents add column if not exists lead_id uuid references leads(id)`.execute(
    db,
  );
  await sql`create index if not exists documents_lead_id_idx on documents (lead_id) where lead_id is not null`.execute(
    db,
  );
  await sql`alter table platform_presales_pair add column demand_clear_supported boolean not null default false`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table platform_presales_pair drop column demand_clear_supported`.execute(db);
  // `lead_id` e o índice pertencem à 0187 (porte L1): a volta dela é que os remove.
}
