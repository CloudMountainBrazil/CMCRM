import { Kysely, PostgresDialect } from "kysely";
import { Pool, type PoolConfig } from "pg";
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

/** No máximo um registro por intervalo: um banco fora derruba todas as conexões ociosas de uma vez. */
export const POOL_ERROR_LOG_INTERVAL_MS = 10_000;

/**
 * CRM-Cb (07/12/2026): `pg.Pool` é um EventEmitter e re-emite o `error` de qualquer cliente
 * OCIOSO (Postgres reiniciando, `57P01`, rede caindo). Sem listener, o Node trata como exceção
 * não tratada e derruba o processo inteiro, então "banco fora" virava "API morta" em segundos.
 * O `pg` já descarta o cliente com erro e abre outro no próximo uso; o handler só impede a morte
 * do processo e registra. NÃO engole erro de consulta: esses chegam ao chamador pela promessa.
 *
 * Registra só o código (`57P01`, `ECONNREFUSED`...): `err.message` de driver pode trazer
 * host/porta/usuário e nada aqui pode vazar URL ou credencial.
 */
export function registrarErroDoPool(
  pool: Pool,
  log: (linha: string) => void = (linha) => console.error(linha),
): void {
  let ultimo = 0;
  pool.on("error", (err: unknown) => {
    const agora = Date.now();
    if (agora - ultimo < POOL_ERROR_LOG_INTERVAL_MS) return;
    ultimo = agora;
    const codigo = (err as { code?: unknown } | null)?.code;
    log(
      `[db] erro em conexão ociosa do pool; o pool reconecta no próximo uso (code=${typeof codigo === "string" ? codigo : "desconhecido"})`,
    );
  });
}

export function createPool(
  connectionString: string,
  poolSize = 10,
  extra: Pick<PoolConfig, "lock_timeout" | "statement_timeout"> = {},
): Pool {
  const pool = new Pool({
    connectionString,
    max: poolSize,
    connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS,
    idle_in_transaction_session_timeout: POOL_IDLE_IN_TRANSACTION_TIMEOUT_MS,
    ...extra,
  });
  registrarErroDoPool(pool);
  return pool;
}

export function createDb(pool: Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
