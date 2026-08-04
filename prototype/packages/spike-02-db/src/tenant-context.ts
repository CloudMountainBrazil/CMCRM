import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./types.js";

export interface TenantContext {
  organizationId: string;
  /** Ausente em jobs de sistema (ex.: reconciliação automática) — audit_log grava actor_user_id nulo nesse caso. */
  userId?: string;
}

/**
 * Toda leitura/escrita de dado de tenant passa por aqui. `set_config(..., true)` é
 * transaction-local (equivalente a SET LOCAL, mas parametrizável — SET LOCAL puro não
 * aceita bind parameters, então string-concatenar o org_id ali seria a única alternativa
 * e violaria a regra do doc 06 §7.2 de nunca montar SQL com entrada).
 *
 * A escolha de `true` (is_local) é o que torna isto seguro sob connection pooling: ao
 * fim da transação (commit ou rollback) o Postgres descarta a config, então a conexão
 * física volta ao pool sem "memória" do tenant anterior. Ver test/pooling-context.test.ts
 * para a prova de que a variante `false` (nível de sessão) vaza entre requisições que
 * reusam a mesma conexão do pool.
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
