import { fileURLToPath } from "node:url";
import path from "node:path";
import { promises as fs, readdirSync } from "node:fs";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { sql } from "kysely";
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
 * ACHADO NOVO (QA F4, 10/11/2026): este número tinha voltado a ficar hardcoded (99), de novo
 * defasado — o repositório já tem 109 migrations reais. `migrate-lifecycle.spec.ts` (apps/api)
 * já resolveu o MESMO problema na F3 (commit `7fccae6e`): mesmo método usado aqui, contando o
 * próprio diretório de migrations (`readdirSync`) em vez de uma segunda constante mantida à
 * mão — o padrão que `tenant-export-completeness.spec.ts` já usa para a lista de tabelas
 * exportadas, consultando o estado real em vez de duplicar.
 *
 * `readdirSync` (síncrono), mesmo motivo do `migrate-lifecycle.spec.ts`: o nome do `it` abaixo
 * precisa do número já no momento em que o módulo carrega.
 */
async function columnExists(
  db: ReturnType<typeof createDb>,
  tableName: string,
  columnName: string,
): Promise<boolean> {
  const tables = await db.introspection.getTables();
  return !!tables.find((t) => t.name === tableName)?.columns.some((c) => c.name === columnName);
}

const TOTAL_DE_MIGRATIONS = readdirSync(path.join(here, "..", "migrations")).filter((name) =>
  /^\d+_.*\.ts$/.test(name),
).length;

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

    // CRM-FINAL3 (0153): para cima, a trilha de documentos substituídos existe.
    expect(await tableExists(ctx.db, "presales_proposal_document_history")).toBe(true);
    // CRM-DISC (0152): para cima, a marca de descarte do PreSales existe.
    expect(await columnExists(ctx.db, "proposals", "presales_discarded_at")).toBe(true);
    // CRM-ENT2 (0151): para cima, os campos opcionais da proposta entregue existem.
    expect(await columnExists(ctx.db, "proposal_items", "part_number")).toBe(true);
    expect(await columnExists(ctx.db, "presales_proposal_provenance", "bom_source")).toBe(true);
    // CRM-G3b (0148): para cima, as colunas do desfecho desfeito existem.
    expect(
      await columnExists(ctx.db, "opportunity_stage_history", "reopened_from_outcome_reason"),
    ).toBe(true);

    const down = await ctx.migrator.migrateDown();
    expect(down.error).toBeUndefined();
    expect(down.results?.[0]?.status).toBe("Success");
    expect(down.results?.[0]?.migrationName).toBe(lastExecuted!.name);
    // ...e para baixo (a 0153 é a última), some.
    if (lastExecuted!.name.startsWith("0153_")) {
      expect(await tableExists(ctx.db, "presales_proposal_document_history")).toBe(false);
    }
    if (lastExecuted!.name.startsWith("0152_")) {
      expect(await columnExists(ctx.db, "proposals", "presales_discarded_at")).toBe(false);
    }
    if (lastExecuted!.name.startsWith("0151_")) {
      expect(await columnExists(ctx.db, "proposal_items", "part_number")).toBe(false);
      expect(await columnExists(ctx.db, "proposal_items", "taxes")).toBe(false);
      expect(await columnExists(ctx.db, "presales_proposal_provenance", "tax_included")).toBe(
        false,
      );
      expect(await columnExists(ctx.db, "presales_proposal_provenance", "bom_source")).toBe(false);
    }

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

  /**
   * CMCRM-014 (QA E2E 08/11/2026) — D-LEGADO do dono: a migration 0103 tem que CONSOLIDAR
   * variantes de grafia existentes (ex. "Indicação"/"INDICACAO " para o mesmo slug
   * `indicacao`) e, só depois, FECHAR a coluna com um `CHECK`. Volta para antes da 0103 (onde
   * `origin` ainda é texto livre), grava as variantes direto por SQL, aplica só a 0103 e prova
   * a contagem por origem antes/depois — se a consolidação for revertida, a mesma origem some
   * em 3 chaves em vez de 1.
   */
  it("migration 0103 consolida variantes de grafia de opportunities.origin num único slug e fecha a lista com CHECK", async () => {
    await ctx.migrator.migrateTo("0095_platform_installation_status_license_verified_at");

    const org = await ctx.db
      .insertInto("organizations")
      .values({ name: "Teste CMCRM-014", slug: `teste-cmcrm-014-${Date.now()}` })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const company = await ctx.db
      .insertInto("companies")
      .values({ organization_id: org.id, name: "Empresa teste CMCRM-014" })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const pipeline = await ctx.db
      .insertInto("pipelines")
      .values({ organization_id: org.id, name: "Pipeline teste", is_default: true })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const stage = await ctx.db
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: pipeline.id,
        key: "negociacao",
        name: "Negociação",
        stage_order: 1,
        type: "aberta",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Três grafias da MESMA origem + uma que não bate com nenhum slug conhecido (fallback) +
    // "presales" (achado QA F2, 08/11/2026, U-INT-06-cmcrm/f2-cmcrm2-f): tem que passar
    // incólume pela consolidação, não cair no fallback 'manual' por não constar do CASE.
    for (const origin of [
      "Indicação",
      "indicacao",
      "INDICACAO  ",
      "Projeto TR Grupo X",
      "presales",
    ]) {
      await ctx.db
        .insertInto("opportunities")
        .values({
          organization_id: org.id,
          name: `Oportunidade (${origin})`,
          company_id: company.id,
          pipeline_id: pipeline.id,
          stage_id: stage.id,
          value: "1000",
          origin,
        })
        .execute();
    }

    const before = await sql<{ origin: string; total: string }>`
      select origin, count(*) as total from opportunities
      where organization_id = ${org.id} group by origin order by origin
    `.execute(ctx.db);
    expect(before.rows.map((r) => r.origin).sort()).toEqual([
      "INDICACAO  ",
      "Indicação",
      "Projeto TR Grupo X",
      "indicacao",
      "presales",
    ]);

    const migrated = await ctx.migrator.migrateTo("0103_opportunity_origin_closed_list");
    expect(migrated.error).toBeUndefined();
    expect(migrated.results?.some((r) => r.status === "Error")).toBe(false);

    const after = await sql<{ origin: string; total: string }>`
      select origin, count(*) as total from opportunities
      where organization_id = ${org.id} group by origin order by origin
    `.execute(ctx.db);
    // As 3 grafias de "indicação" consolidaram num único slug; a origem desconhecida cai no
    // fallback 'manual' — nunca inventa uma categoria nova.
    expect(after.rows).toEqual([
      { origin: "indicacao", total: "3" },
      { origin: "manual", total: "1" },
      { origin: "presales", total: "1" },
    ]);

    await expect(
      ctx.db
        .insertInto("opportunities")
        .values({
          organization_id: org.id,
          name: "Oportunidade origem inválida",
          company_id: company.id,
          pipeline_id: pipeline.id,
          stage_id: stage.id,
          value: "1000",
          origin: "Indicação",
        })
        .execute(),
    ).rejects.toThrow(/opportunities_origin_ck/);

    await ctx.db.deleteFrom("organizations").where("id", "=", org.id).execute();
    await ctx.migrator.migrateToLatest();
  }, 60_000);

  it("0176/0177 (chegar a data): ida e volta preserva a regra antiga; com regra nova a volta se recusa", async () => {
    await ctx.migrator.migrateToLatest();
    const { rows } = await sql<{ id: string }>`
      insert into organizations (name, slug) values ('volta 0176', 'volta-0176') returning id
    `.execute(ctx.db);
    const org = rows[0]!.id;
    const regra = (tipo: string, campo: string | null, dias: number | null) =>
      sql`
        insert into automation_rules
          (organization_id, name, entity_type, trigger_type, trigger_field, trigger_days, action_type)
        values (${org}, ${tipo}, 'opportunity', ${tipo}, ${campo}, ${dias}, 'criar_tarefa')
      `.execute(ctx.db);
    const validadas = await sql<{ conname: string; convalidated: boolean }>`
      select conname, convalidated from pg_constraint
      where conname in ('automation_rules_trigger_date_ck', 'automation_rules_trigger_type_ck')
      order by conname
    `.execute(ctx.db);
    expect(validadas.rows.map((r) => r.convalidated)).toEqual([true, true]);
    try {
      await expect(regra("chegar_data", "deadline", null)).rejects.toThrow(/trigger_date_ck/);
      await sql`
        insert into automation_rules (organization_id, name, entity_type, trigger_type, action_type)
        values (${org}, 'antiga', 'company', 'registro_criado', 'criar_tarefa')
      `.execute(ctx.db);
      const volta = () => ctx.migrator.migrateTo("0175_vertical_catalog_validar_restricoes");

      expect((await volta()).error).toBeUndefined();
      expect(await columnExists(ctx.db, "automation_rules", "trigger_days")).toBe(false);
      expect((await ctx.migrator.migrateToLatest()).error).toBeUndefined();

      await regra("chegar_data", "deadline", -30);
      expect(String((await volta()).error)).toContain("mantenha a migração 0176");
      expect(await columnExists(ctx.db, "automation_rules", "trigger_days")).toBe(true);
      const nomes = await sql<{ name: string }>`
        select name from automation_rules where organization_id = ${org} order by name
      `.execute(ctx.db);
      expect(nomes.rows.map((r) => r.name)).toEqual(["antiga", "chegar_data"]);
    } finally {
      await sql`delete from organizations where id = ${org}`.execute(ctx.db);
    }
  });
});
