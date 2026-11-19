import { sql, type Kysely } from "kysely";
import type { Database } from "db";

export type ResultadoComTrava<T> = { executado: true; valor: T } | { executado: false };

/**
 * Trava de SESSÃO do Postgres (`pg_try_advisory_lock`) — o "único executor" do sondador, do feed e
 * da reconciliação (doc 02 §3.3: "por um único executor (trava no banco)"). Vale entre processos e
 * entre réplicas da API; quem não consegue a trava PULA a volta, não espera.
 *
 * A trava pertence à CONEXÃO, então ela é tomada e solta na MESMA conexão dedicada
 * (`db.connection()`), e `fn` usa o pool normal. Se a API cai, o Postgres solta a trava junto com a
 * conexão: nenhum executor fica preso.
 *
 * Se o `pg_advisory_unlock` falhar a falha sobe (vai ao log de quem chama); a trava só some quando a
 * conexão fecha. É o pior caso conhecido e ele é ruidoso, não silencioso.
 */
export async function comTravaDeSessao<T>(
  db: Kysely<Database>,
  chave: string,
  fn: () => Promise<T>,
): Promise<ResultadoComTrava<T>> {
  return db.connection().execute(async (conexao) => {
    const r = await sql<{ ok: boolean }>`
      select pg_try_advisory_lock(hashtextextended(${chave}, 0)) as ok
    `.execute(conexao);
    if (!r.rows[0]?.ok) return { executado: false } as const;
    try {
      return { executado: true, valor: await fn() } as const;
    } finally {
      await sql`select pg_advisory_unlock(hashtextextended(${chave}, 0))`.execute(conexao);
    }
  });
}
