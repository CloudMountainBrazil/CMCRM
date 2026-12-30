import { sql, type Kysely } from "kysely";

/**
 * Teto de custo por chamada (contrato CMSaaS de 30/12/2026) e limite opcional em reais. Só
 * aditiva. `quote_id` identifica a reserva que pode ser conciliada pela chave; `resend` marca a
 * que o CMSaaS mandou reenviar com a mesma chave; `lost`, a cobrada cuja resposta se perdeu. Os números 0196 a 0214 são de outros lotes e
 * precisam entrar antes desta em qualquer banco preservado.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table ai_budget_reservations add column quote_id text, add column resend boolean not null default false, add column lost boolean not null default false`.execute(
    db,
  );
  await sql`alter table organizations add column ai_monthly_budget_brl numeric(14,2) check (ai_monthly_budget_brl >= 0)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table organizations drop column if exists ai_monthly_budget_brl`.execute(db);
  await sql`alter table ai_budget_reservations drop column if exists quote_id, drop column if exists resend, drop column if exists lost`.execute(
    db,
  );
}
