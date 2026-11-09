import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Testa `up()` E `down()` das 56 migrations de verdade (plano operacional item 7 da Fase 2)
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
 * Número de migrations no repositório. Sobe junto com cada migration nova.
 *
 * Foi de 66 para 68 quando `0064_master_email` e `0065_readai_calendar_match` foram trazidas das
 * branches órfãs das Fases 9 e 10 do doc 14 — estavam aplicadas no banco de desenvolvimento e não
 * existiam em branch integrada nenhuma. Este teste sobe e desce a sequência completa contra um
 * Postgres real, e foi ele que provou que as duas descem limpas.
 *
 * Foi de 85 para 88 em 06/10/2026: a suíte ficou parada por 6 dias (Docker do host não criava o
 * container de teste) e, ao voltar, 3 migrations legítimas já aplicadas não estavam refletidas
 * aqui — `0086_opportunity_enrichment_suggestions`, `0087_opportunity_enrichment_suggestions_
 * source_cnpj` e `0088_audit_log_hash_and_token_redaction` (esta última aplicada em 03/10/2026).
 * Conferidas uma a uma contra `packages/db/migrations/` antes de subir o número — este teste
 * existe para PEGAR migration inesperada, não para ser ajustado às cegas.
 *
 * Foi de 88 para 91 com três migrations legítimas não documentadas aqui (o número subiu em
 * commits isolados, sem atualizar este comentário — conferidas agora uma a uma contra
 * `packages/db/migrations/`):
 * `0089_platform_commands_started_at` (10/10/2026) acrescenta `started_at` em
 * `platform_commands`, contrato 1 de 2 da idempotência de comando por `cmsaas_command_id`
 * (ordem do dono, 10/10/2026) — distingue "morreu em execução" de "está executando agora".
 * `0090_audit_log_redact_historical_secrets` (12/10/2026, autorizado pelo dono) redige, só no
 * HISTÓRICO anterior à 0088, o valor de segredo (`password_hash`/tokens cifrados) dentro de
 * `changes` em `audit_log`, sem apagar linha — ledger de auditoria continua íntegro.
 * `0091_f11_hardware_hourly_double` (22/10/2026) troca 4 colunas de `hardware_samples_hourly`
 * de `integer` para `double precision` — a tabela guarda MÉDIA, não amostra bruta, e
 * `mediaDeHardware()` falhava com `invalid input syntax for type integer` em todo valor não
 * redondo, 1285x nos logs do Postgres desde 25/09/2026.
 *
 * De 91 para 92 (29/10/2026, Fase 2 tarefa C2): `0092_opportunity_enrichment_review` acrescenta
 * as 5 colunas de enriquecimento por edital em `opportunities` (decisão do dono C2-1),
 * `ai_run_id`/`previous_value` e o status `'superada'` em
 * `opportunity_enrichment_suggestions` (decisões C2-3/C2-4/C2-5).
 *
 * De 92 para 93 (29/10/2026, Fase 2 tarefa C4, integração CMI1): `0093_account_intelligence_
 * sow_purchasing_power` acrescenta `sow_percent`/`purchasing_power_level` em
 * `account_intelligence_snapshots` (decisão do dono C4-6) — numerada depois da 0092 (C2) por
 * ser outra frente da mesma Fase 2, aplicada no dev NA ORDEM 0092 → 0093; esta constante só foi
 * atualizada aqui, na integração, porque a branch C4 nunca tocou este arquivo isoladamente.
 */
const EXPECTED_MIGRATIONS = 97;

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
