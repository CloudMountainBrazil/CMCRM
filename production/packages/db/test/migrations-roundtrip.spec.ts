import { fileURLToPath } from "node:url";
import path from "node:path";
import { promises as fs } from "node:fs";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { createDb, createPool } from "../src/db.js";

/**
 * Doc 18 Fase 3, item 10: `packages/db` não tinha NENHUM teste automatizado — as 63
 * migrations só eram exercitadas via `migrate:up` real (nunca `down`) pelo job "test" do CI
 * (apps/api) e pelo host de dev. Ninguém provava que uma migration com `down()` quebrado
 * (erro de sintaxe, ordem errada de DROP por causa de FK) só seria descoberto manualmente,
 * dias depois, na hora de reverter algo em produção de verdade.
 *
 * Roda contra o MESMO Postgres de teste efêmero (porta 5546, tmpfs, descartável de
 * propósito — `docker-compose.test.yml`) que `apps/api`/`infra/temporal` já usam. Termina no
 * MESMO estado em que começou (schema migrado ao topo) — seguro de rodar tanto no host de
 * dev compartilhado quanto num container fresco de CI.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });

if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda dos specs de infra/temporal).",
  );
}

function buildMigrator() {
  const pool = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
  const db = createDb(pool);
  const migrator = new Migrator({
    db,
    provider: new FileMigrationProvider({
      fs,
      path,
      migrationFolder: path.join(here, "..", "migrations"),
    }),
  });
  return { db, migrator, pool };
}

async function tableExists(db: ReturnType<typeof createDb>, tableName: string): Promise<boolean> {
  const tables = await db.introspection.getTables();
  return tables.some((t) => t.name === tableName);
}

/**
 * Sobe a cada migration nova. Vive aqui e em `migrate-lifecycle.spec.ts` (apps/api) — os dois
 * precisam subir juntos. Achado na integração CMI1 (Fase 2): estava parado em 89 desde o
 * commit `a3ef36c`, 2 migrations atrás do `EXPECTED_MIGRATIONS` de `apps/api` (que já estava em
 * 91 antes desta integração) — drift pré-existente em `master`, não introduzido pelas 4 frentes
 * (C2/C4/C10/X2) desta obra. Corrigido para o valor real: 91 (master) + 0092 (C2) + 0093 (C4).
 */
const TOTAL_DE_MIGRATIONS = 95;

describe("migrations de packages/db são reversíveis de verdade (doc 18 Fase 3, item 10)", () => {
  let ctx: ReturnType<typeof buildMigrator>;

  beforeAll(() => {
    ctx = buildMigrator();
  });

  afterAll(async () => {
    // Garante que o banco de teste compartilhado sai do teste no MESMO estado (migrado ao
    // topo) em que qualquer outro spec (apps/api, infra/temporal) espera encontrá-lo —
    // mesmo se uma asserção falhar no meio.
    await ctx.migrator.migrateToLatest();
    await ctx.pool.end();
  });

  /**
   * Doc 19 Fase 4 — o número saiu de dentro da asserção. Ele estava cravado em dois lugares
   * (aqui e em `apps/api/test/migrations/migrate-lifecycle.spec.ts`), e a migration desta
   * fase atualizou um e não o outro: a validação local passou e a CI reprovou, porque
   * `pnpm --filter api test` não alcança `packages/db`. O gate é `pnpm test`, recursivo.
   */
  it(`migrateToLatest() aplica as ${TOTAL_DE_MIGRATIONS} migrations sem erro e o schema real existe (tabela organizations)`, async () => {
    const { error, results } = await ctx.migrator.migrateToLatest();
    expect(error).toBeUndefined();
    expect(results?.some((r) => r.status === "Error")).toBe(false);
    expect(await tableExists(ctx.db, "organizations")).toBe(true);
    expect(await tableExists(ctx.db, "today_digest_preferences")).toBe(true);
  });

  it("migrateDown() desfaz a ÚLTIMA migration real sem erro, e reaplicá-la (migrateToLatest) restaura o schema", async () => {
    const before = await ctx.migrator.getMigrations();
    const lastExecuted = [...before].reverse().find((m) => m.executedAt);
    expect(lastExecuted).toBeDefined();

    const down = await ctx.migrator.migrateDown();
    expect(down.error).toBeUndefined();
    expect(down.results?.[0]?.status).toBe("Success");
    expect(down.results?.[0]?.migrationName).toBe(lastExecuted!.name);

    const reapply = await ctx.migrator.migrateToLatest();
    expect(reapply.error).toBeUndefined();
    expect(reapply.results?.some((r) => r.status === "Error")).toBe(false);

    const after = await ctx.migrator.getMigrations();
    expect(after.every((m) => m.executedAt)).toBe(true);
  });

  it("round-trip completo (down-all + up) não deixa o schema num estado quebrado — prova real de reversibilidade, não só leitura de código", async () => {
    let result = await ctx.migrator.migrateDown();
    while (result.results && result.results.length > 0) {
      expect(result.error).toBeUndefined();
      expect(result.results[0]?.status).toBe("Success");
      result = await ctx.migrator.migrateDown();
    }
    expect(result.error).toBeUndefined();
    expect(await tableExists(ctx.db, "organizations")).toBe(false);

    const backUp = await ctx.migrator.migrateToLatest();
    expect(backUp.error).toBeUndefined();
    expect(backUp.results?.some((r) => r.status === "Error")).toBe(false);
    expect(backUp.results?.length).toBe(TOTAL_DE_MIGRATIONS);
    expect(await tableExists(ctx.db, "organizations")).toBe(true);
    expect(await tableExists(ctx.db, "today_digest_preferences")).toBe(true);
  }, 120_000);
});
