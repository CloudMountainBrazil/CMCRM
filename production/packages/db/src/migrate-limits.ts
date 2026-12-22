import { Migrator, type MigrationResultSet, type MigratorProps } from "kysely/migration";
import { createDb, createPool } from "./db.js";

/**
 * Limite de espera das migrações. Um `ALTER TABLE` que espera atrás de uma transação longa
 * enfileira atrás de si TODA escrita nova na tabela; sem teto, o produto para junto. O limite
 * mora no executor (vale para todas as migrações, sem editar as já aplicadas): a sessão desiste
 * em 5 s, o Kysely desfaz o lote inteiro (uma transação só) e o executor tenta de novo depois.
 */
export const MIGRATION_LOCK_TIMEOUT_MS = 5_000;
export const MIGRATION_STATEMENT_TIMEOUT_MS = 5 * 60_000;
export const MIGRATION_RETRIES = 5;

/** `lock_not_available`, `deadlock_detected` e `query_canceled` (o `statement_timeout`). */
const CODIGOS_DE_ESPERA = new Set(["55P03", "40P01", "57014"]);

export type MigrationCommand = "up" | "down" | "down-all";

export interface MigrateOptions {
  connectionString: string;
  command: MigrationCommand;
  migrator: Omit<MigratorProps, "db">;
  /** Espera antes da nova tentativa `n` (1..5): 2 s, 4 s, 8 s, 16 s, 32 s. */
  wait?: (attempt: number) => Promise<void>;
  log?: (line: string) => void;
}

const esperaPadrao = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));

export async function migrateWithLimits(options: MigrateOptions): Promise<MigrationResultSet> {
  const { connectionString, command, wait = esperaPadrao, log = console.log } = options;
  const db = createDb(
    createPool(connectionString, 1, {
      lock_timeout: MIGRATION_LOCK_TIMEOUT_MS,
      statement_timeout: MIGRATION_STATEMENT_TIMEOUT_MS,
    }),
  );
  const migrator = new Migrator({ ...options.migrator, db });
  const passo = () => (command === "up" ? migrator.migrateToLatest() : migrator.migrateDown());

  /** Um passo com as novas tentativas. Só repete o que foi desfeito por espera. */
  const comTentativas = async (): Promise<MigrationResultSet> => {
    for (let attempt = 1; ; attempt += 1) {
      const saida = await passo().catch((error: unknown) => ({ error }) as MigrationResultSet);
      const code = (saida.error as { code?: unknown } | undefined)?.code;
      if (typeof code !== "string" || !CODIGOS_DE_ESPERA.has(code)) return saida;
      if (attempt > MIGRATION_RETRIES) return saida;
      log(
        `[espera] migração desfeita (code=${code}); nova tentativa ${attempt}/${MIGRATION_RETRIES}`,
      );
      await wait(attempt);
    }
  };

  try {
    if (command !== "down-all") return await comTentativas();
    let last: MigrationResultSet | undefined;
    for (;;) {
      const result = await comTentativas();
      if (result.error) return result;
      if (result.results?.length === 0) return last ?? result;
      last = result;
    }
  } finally {
    await db.destroy();
  }
}
