import { promises as fs, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { FileMigrationProvider, Migrator, NO_MIGRATIONS } from "kysely/migration";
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

/** Passos individuais de `migrateDown()` antes do `migrateTo(NO_MIGRATIONS)` (ver o caso abaixo). */
const SINGLE_DOWN_STEPS = 3;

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

  // Alcance deliberado (MUDANÇA ACEITA pelo dono, 28/11/2026): `migrateDown()` é exercitado em
  // só os SINGLE_DOWN_STEPS (3) últimos passos individuais; as demais (total − 3) são desfeitas de
  // uma vez por `migrateTo(NO_MIGRATIONS)`. NÃO é equivalente ao laço antigo de uma chamada de
  // `migrateDown()` por migration — o custo quadrático dele (~6 introspecções por chamada)
  // levava 20–30 s no dev.
  it(`migrateDown() em ${SINGLE_DOWN_STEPS} passos individuais + migrateTo(NO_MIGRATIONS) no restante desfazem as ${EXPECTED_MIGRATIONS} migrations sem erro, restando só as tabelas do Kysely`, async () => {
    const pool = createPool(lifecycleUrl(), 1);
    const db = createDb(pool);
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    try {
      // Ordem esperada do down: a inversa da ordem de aplicação (nome do arquivo, crescente).
      const expectedOrder = (await migrator.getMigrations()).map((m) => m.name).reverse();
      expect(expectedOrder).toHaveLength(EXPECTED_MIGRATIONS);

      // Contrato do migrateDown() em si: cada chamada desfaz exatamente UMA migration, a última
      // aplicada. Os SINGLE_DOWN_STEPS passos individuais têm de desfazer, pelo nome, as últimas
      // SINGLE_DOWN_STEPS migrations, na ordem inversa de aplicação.
      const singleNames: string[] = [];
      for (let step = 0; step < SINGLE_DOWN_STEPS; step++) {
        const { error, results } = await migrator.migrateDown();
        expect(error).toBeUndefined();
        expect(results?.length).toBe(1);
        expect(results?.every((r) => r.status === "Success" && r.direction === "Down")).toBe(true);
        singleNames.push(...(results ?? []).map((r) => r.migrationName));
      }
      expect(singleNames).toEqual(expectedOrder.slice(0, SINGLE_DOWN_STEPS));

      // O restante de uma vez (uma só introspecção): exatamente as migrations que ainda faltavam
      // (total − SINGLE_DOWN_STEPS), sem repetir nenhuma das já desfeitas acima.
      const { error, results } = await migrator.migrateTo(NO_MIGRATIONS);
      expect(error).toBeUndefined();
      expect(results?.every((r) => r.status === "Success" && r.direction === "Down")).toBe(true);
      const bulkNames = (results ?? []).map((r) => r.migrationName);
      expect(bulkNames).toHaveLength(EXPECTED_MIGRATIONS - SINGLE_DOWN_STEPS);
      expect(bulkNames).toEqual(expectedOrder.slice(SINGLE_DOWN_STEPS));

      // Ordem total e contagem total, cada migration contada uma única vez.
      const undoneNames = [...singleNames, ...bulkNames];
      expect(undoneNames).toHaveLength(EXPECTED_MIGRATIONS);
      expect(undoneNames).toEqual(expectedOrder);

      // Nada mais a desfazer.
      const again = await migrator.migrateDown();
      expect(again.error).toBeUndefined();
      expect(again.results ?? []).toEqual([]);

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
