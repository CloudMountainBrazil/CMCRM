import { promises as fs, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Testa `up()` E `down()` de TODAS as migrations de verdade (plano operacional item 7 da Fase 2)
 * — roda contra um banco Postgres NOVO, dedicado só a este spec (`cmcrm_test_migrations_
 * lifecycle`, criado/derrubado aqui), nunca o `cmcrm_test` compartilhado pelos outros specs
 * (que outros arquivos desta suíte dependem ter o schema presente — `migrateDown` até o
 * fim apagaria tudo debaixo deles). Mesma verificação manual já feita uma vez fora do CI
 * (ver relatório de fechamento da Fase 2) — este arquivo a torna repetível/automatizada.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbName = "cmcrm_test_migrations_lifecycle";

function adminUrl(): string {
  const base = process.env.MIGRATOR_DATABASE_URL;
  if (!base) throw new Error("MIGRATOR_DATABASE_URL ausente");
  return base; // conecta no cmcrm_test já existente, só para emitir CREATE/DROP DATABASE
}

function lifecycleUrl(): string {
  const url = new URL(adminUrl());
  url.pathname = `/${dbName}`;
  return url.toString();
}

/**
 * ACHADO NOVO (F3, 09/11/2026): este número já estava hardcoded em 99 e defasado antes mesmo
 * desta onda — o repositório já tinha 103 arquivos de migration (3 sessões da F3 acrescentam
 * mais, em paralelo, nas próprias branches). Mantê-lo como constante escrita à mão exigia que
 * CADA sessão soubesse o total das outras 2 para não quebrar este teste à toa — exatamente o
 * problema que `tenant-export-completeness.spec.ts` já resolveu para a lista de tabelas
 * exportadas: consulta o estado REAL (lá, `information_schema`; aqui, o próprio diretório de
 * migrations) em vez de uma segunda lista mantida à mão.
 *
 * `readdirSync` (síncrono) porque o nome do `describe()` precisa do número já no momento em
 * que o módulo carrega — `FileMigrationProvider` abaixo continua lendo o diretório do jeito
 * dele (assíncrono, via `fs.readdir`), esta constante só conta para montar a expectativa.
 */
const EXPECTED_MIGRATIONS = readdirSync(migrationFolder).filter((name) =>
  /^\d+_.*\.ts$/.test(name),
).length;

describe(`migrations: up() e down() de verdade, todas as ${EXPECTED_MIGRATIONS}`, () => {
  beforeAll(async () => {
    const admin = new Client({ connectionString: adminUrl() });
    await admin.connect();
    try {
      // `dbName` é uma constante do módulo (linha 19), nunca entrada externa/usuário — DDL
      // de banco não aceita bind parameter para identificador, mesmo padrão/justificativa já
      // usado em packages/db/scripts/bootstrap-roles.ts (escapeLiteral/DDL de role).
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`drop database if exists ${dbName} with (force)`);
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`create database ${dbName}`);
    } finally {
      await admin.end();
    }
  });

  afterAll(async () => {
    const admin = new Client({ connectionString: adminUrl() });
    await admin.connect();
    try {
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`drop database if exists ${dbName} with (force)`);
    } finally {
      await admin.end();
    }
  });

  it(`migrateToLatest() aplica as ${EXPECTED_MIGRATIONS} migrations sem erro`, async () => {
    const pool = createPool(lifecycleUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    try {
      const { error, results } = await migrator.migrateToLatest();
      expect(error).toBeUndefined();
      expect(results?.length).toBe(EXPECTED_MIGRATIONS);
      expect(results?.every((r) => r.status === "Success")).toBe(true);

      const tables = await db
        .selectFrom("information_schema.tables" as never)
        .select(["table_name" as never])
        .where("table_schema" as never, "=", "public")
        .execute();
      // 53 migrations criam bem mais que 53 tabelas (várias por migration) — só confirma
      // que o schema real foi criado, não conta exata (frágil a mudanças futuras de schema).
      expect((tables as { table_name: string }[]).length).toBeGreaterThan(20);
      expect((tables as { table_name: string }[]).some((t) => t.table_name === "companies")).toBe(
        true,
      );
    } finally {
      await db.destroy();
    }
  });

  it(`migrateDown() repetido desfaz as ${EXPECTED_MIGRATIONS} migrations sem erro, restando só as tabelas do Kysely`, async () => {
    const pool = createPool(lifecycleUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    try {
      let undone = 0;
      for (;;) {
        const { error, results } = await migrator.migrateDown();
        expect(error).toBeUndefined();
        if (!results || results.length === 0) break;
        expect(results.every((r) => r.status === "Success")).toBe(true);
        undone += results.length;
        // Guarda do laço: precisa acompanhar o número de migrations, senão o teste falha com
        // "não convergiu" a cada migration nova em vez de dizer o que realmente mudou.
        if (undone > EXPECTED_MIGRATIONS)
          throw new Error("loop de down() não convergiu — possível bug no teste");
      }
      expect(undone).toBe(EXPECTED_MIGRATIONS);

      const tables = await db
        .selectFrom("information_schema.tables" as never)
        .select(["table_name" as never])
        .where("table_schema" as never, "=", "public")
        .execute();
      const names = (tables as { table_name: string }[]).map((t) => t.table_name).sort();
      expect(names).toEqual(["kysely_migration", "kysely_migration_lock"]);
    } finally {
      await db.destroy();
    }
  });
});
