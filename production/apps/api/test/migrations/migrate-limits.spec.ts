import { randomUUID } from "node:crypto";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { sql, type Kysely } from "kysely";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateWithLimits, MIGRATION_LOCK_TIMEOUT_MS } from "db";

/**
 * Migração atrás de uma transação aberta: desiste em `lock_timeout`, as escritas seguem e a nova
 * tentativa passa. Roda em um banco DESCARTÁVEL criado aqui.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../../packages/db/.env.test"), quiet: true });
const base = process.env.MIGRATOR_DATABASE_URL!;
if (!base?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("MIGRATOR_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

const dbName = `mig_limits_${randomUUID().slice(0, 8)}`;
const comBanco = (nome: string) => Object.assign(new URL(base), { pathname: `/${nome}` }).toString();

async function com<T>(url: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await com(comBanco("postgres"), (c) => c.query(`create database ${dbName}`));
  await com(comBanco(dbName), (c) => c.query("create table alvo (id int)"));
});
afterAll(async () => {
  await com(comBanco("postgres"), (c) =>
    c.query(`drop database if exists ${dbName} with (force)`),
  );
});

describe("executor de migrações: limite de espera", () => {
  it("desiste da tabela presa, libera as escritas e passa na nova tentativa", async () => {
    const preso = new Client({ connectionString: comBanco(dbName) });
    await preso.connect();
    await preso.query("begin");
    await preso.query("select * from alvo"); // AccessShareLock até o fim da transação

    const linhas: string[] = [];
    let escritaMs = 0;
    let escrita: Promise<void> | undefined;
    const inicio = Date.now();
    // A escrita entra na fila ATRÁS do ALTER, 1 s depois de a migração começar a esperar.
    const agendada = new Promise<void>((resolve) => {
      setTimeout(() => {
        const t = Date.now();
        escrita = com(comBanco(dbName), async (c) => {
          await c.query("insert into alvo values (1)");
          escritaMs = Date.now() - t;
        });
        resolve();
      }, 1000);
    });

    const { error, results } = await migrateWithLimits({
      connectionString: comBanco(dbName),
      command: "up",
      migrator: {
        provider: {
          getMigrations: async () => ({
            "0001_coluna": {
              up: async (db: Kysely<unknown>) => {
                await sql`alter table alvo add column nome text`.execute(db);
              },
            },
          }),
        },
      },
      log: (l) => linhas.push(l),
      // Antes da nova tentativa: a escrita já passou (com a transação ainda aberta) e a presa solta.
      wait: async () => {
        await agendada;
        await escrita;
        await preso.query("commit");
      },
    });
    await preso.end();

    expect(error).toBeUndefined();
    expect(results?.map((r) => r.status)).toEqual(["Success"]);
    expect(linhas).toEqual(["[espera] migração desfeita (code=55P03); nova tentativa 1/5"]);
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(MIGRATION_LOCK_TIMEOUT_MS);
    expect(escritaMs).toBeGreaterThan(0);
    expect(escritaMs).toBeLessThan(MIGRATION_LOCK_TIMEOUT_MS + 1000);
    const colunas = await com(comBanco(dbName), (c) =>
      c.query("select nome from alvo"),
    );
    expect(colunas.rowCount).toBe(1);
  }, 30_000);
});
