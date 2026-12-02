import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import type { Database } from "./types.js";

/**
 * CRM2 (02/12/2026): rede de segurança, não a correção. Uma transação que vaza (ou um deadlock
 * de pool: transação aberta esperando uma segunda conexão) deixava a API inteira pendurada por
 * 2h na demo. Agora o pior caso tem teto: quem espera conexão desiste em 15 s com erro (em vez de
 * pendurar sem fim) e o Postgres derruba por conta própria a conexão `idle in transaction` há
 * mais de 120 s, devolvendo o slot ao pool.
 */
export const POOL_CONNECTION_TIMEOUT_MS = 15_000;
export const POOL_IDLE_IN_TRANSACTION_TIMEOUT_MS = 120_000;

export function createPool(connectionString: string, poolSize = 10): Pool {
  return new Pool({
    connectionString,
    max: poolSize,
    connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS,
    idle_in_transaction_session_timeout: POOL_IDLE_IN_TRANSACTION_TIMEOUT_MS,
  });
}

export function createDb(pool: Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
