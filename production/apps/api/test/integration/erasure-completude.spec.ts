import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { FORA_DO_ESQUECIMENTO, FREE_TEXT_TARGETS, OTHER_PLACES, SCRUB_STEPS } from "db";
import { closeTestDbConnections, getMigratorDb } from "../helpers/test-db.js";

/** Tabela de tenant com texto está no esquecimento ou fora dele por escrito. */
afterAll(closeTestDbConnections);

const alcancadas = new Set(
  [...FREE_TEXT_TARGETS, ...OTHER_PLACES, ...SCRUB_STEPS].map((p) => p.table),
);

describe("esquecimento: completude das tabelas", () => {
  it("toda tabela de tenant com texto está alcançada ou fora com motivo", async () => {
    const { rows } = await sql<{ table_name: string }>`
      select distinct c.table_name
        from information_schema.columns c
        join information_schema.tables t using (table_schema, table_name)
       where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
         and (c.data_type in ('text', 'character varying', 'json', 'jsonb')
              or c.udt_name in ('_text', '_varchar', '_jsonb'))
         and exists (select 1 from information_schema.columns o
                      where o.table_schema = 'public' and o.table_name = c.table_name
                        and o.column_name = 'organization_id')
       order by 1`.execute(getMigratorDb());
    expect(rows.length).toBeGreaterThan(50);
    const semDecisao = rows
      .map((r) => r.table_name)
      .filter((t) => !alcancadas.has(t) && !(t in FORA_DO_ESQUECIMENTO));
    expect(
      semDecisao,
      "Registre em packages/db/src/erasure-text-scrub.ts: FREE_TEXT_TARGETS, OTHER_PLACES ou FORA_DO_ESQUECIMENTO",
    ).toEqual([]);
  });

  it("nenhuma tabela está alcançada e fora ao mesmo tempo", () => {
    expect([...alcancadas].filter((t) => t in FORA_DO_ESQUECIMENTO)).toEqual([]);
  });
});
