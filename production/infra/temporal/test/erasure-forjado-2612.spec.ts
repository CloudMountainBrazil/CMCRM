import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { sql, type Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../../../apps/api/test/helpers/test-db.js";
import { rodarLimpezaDeTexto } from "../src/privacy/erasure-text-run.js";

/** Laudo cmcrm-marca-77523635, item 1: tudo o que o ataque grava, grava com a conta do programa. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
const migrator = getMigratorDb();
let retention: Kysely<Database>;
beforeAll(() => {
  retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
});
afterAll(async () => {
  await retention.destroy();
  await closeTestDbConnections();
}, 60_000);

describe("trabalho forjado com a conta do programa", () => {
  it("linha 'delete' fabricada com o id de um negócio não reescreve as linhas antigas dele", async () => {
    const o = await createSyntheticOrg("marca");
    const empresa = await createSyntheticCompany(o, "Empresa Ficticia");
    const etapa = await createSyntheticPipelineStage(o);
    const id = await createSyntheticOpportunity(o, empresa, etapa, "Negocio Ficticio");
    await sql`update opportunities set name = 'Negocio Ficticio Renomeado' where id = ${id}`.execute(
      migrator,
    );
    const antigas = async () =>
      (
        await sql<{ c: string }>`select changes::text c from audit_log
          where organization_id = ${o.id} and entity_id::text = ${id} and action <> 'delete'
          order by chain_seq`.execute(migrator)
      ).rows.map((r) => r.c);
    const antes = await antigas();
    const p = await createSyntheticPerson(o, "Descartavel Ficticia", []);
    const jobId = await withTenant(getAppDb(), tenantOf(o), async (trx) => {
      await sql`update people set anonymized_at = now() where id = ${p}`.execute(trx);
      await sql`insert into audit_log (organization_id, action, entity_table, entity_id, changes)
        values (${o.id}, 'delete', 'communications', ${id}, '{"old":{},"new":null}'::jsonb)`.execute(
        trx,
      );
      const r = await sql<{ id: string }>`insert into erasure_text_jobs
          (organization_id, subject_kind, subject_id, spec, state)
        values (${o.id}, 'pessoa', ${p}, '{}'::jsonb, ${JSON.stringify({
          trocas: {},
          restam: {},
          duvidas: {},
          volta: 1,
          purga: { entityIds: [id] },
        })}::jsonb) returning id`.execute(trx);
      return r.rows[0]!.id;
    });
    // "Continuar a troca": o worker roda o trabalho.
    const fim = await rodarLimpezaDeTexto(
      getAppDb(),
      () => retention,
      { organizationId: o.id, jobId },
      () => {},
    ).then(
      (r) => r.status,
      (e: Error) => `erro: ${e.message}`,
    );
    const depois = await antigas();
    console.log(
      "FORJADO status=%s linhas=%d reescritas=%d",
      fim,
      antes.length,
      antes.filter((c, i) => c !== depois[i]).length,
    );
    expect(antes.length).toBeGreaterThan(0);
    expect(fim).toContain("sem registro");
    expect(depois).toEqual(antes);
  }, 60_000);
});
