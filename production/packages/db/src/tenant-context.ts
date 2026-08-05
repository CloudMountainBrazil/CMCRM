import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./types.js";

export interface TenantContext {
  organizationId: string;
  /** Ausente em jobs de sistema — audit_log grava actor_user_id nulo nesse caso. */
  userId?: string;
}

/**
 * Padrão provado no Gate E, Spike 2 (ADR 0002 §3.2/§3.3) — copiado tal qual, não
 * reinventado (doc 10 §2 item 4). `set_config(..., true)` é transaction-local: ao fim da
 * transação o Postgres descarta a config, então a conexão física volta "limpa" ao pool
 * mesmo sob reuso agressivo de conexão (`pg.Pool`). A variante `false` (nível de sessão)
 * vaza tenant entre requisições que reusam a mesma conexão — não usar.
 */
export async function withTenant<T>(
  db: Kysely<Database>,
  context: TenantContext,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.current_org_id', ${context.organizationId}, true)`.execute(trx);
    await sql`select set_config('app.current_user_id', ${context.userId ?? null}, true)`.execute(trx);
    return fn(trx);
  });
}
