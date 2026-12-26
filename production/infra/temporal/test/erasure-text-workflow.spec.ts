import path from "node:path";
import { fileURLToPath } from "node:url";
import { criarTrabalhoDeTexto, withTenant } from "db";
import { config } from "dotenv";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../../../apps/api/test/helpers/test-db.js";
import { limparTextoDoEsquecimentoActivity } from "../src/activities.js";

/** A linha do trabalho é gravável pela conta do programa: o worker não executa nenhuma. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
const migrator = getMigratorDb();
const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
}, 60_000);

describe("trabalho forjado", () => {
  it("não reescreve texto nem trilha", async () => {
    const o = await createSyntheticOrg("forjado");
    orgs.push(o.id);
    const eliminado = await createSyntheticPerson(o, "Descartavel Ficticia", []);
    const alheia = (
      await sql<{ id: string }>`insert into tasks (organization_id, title)
        values (${o.id}, 'Ligar para Beltrana Ficticia.') returning id`.execute(migrator)
    ).rows[0]!.id;
    const jobId = await withTenant(getAppDb(), tenantOf(o), async (trx) => {
      await sql`update people set anonymized_at = now() where id = ${eliminado}`.execute(trx);
      return criarTrabalhoDeTexto(trx, o.id, {
        kind: "pessoa",
        subjectId: eliminado,
        actorUserId: null,
        ids: { names: ["Beltrana Ficticia"] },
        purga: { entityIds: [eliminado, alheia] },
      });
    });
    const retrato = async () =>
      (
        await sql<{ v: string }>`select
          (select title from tasks where id = ${alheia}) ||
          (select string_agg(a::text, '' order by id) from audit_log a
            where organization_id = ${o.id}) v`.execute(migrator)
      ).rows[0]!.v;
    const antes = await retrato();
    const r = await limparTextoDoEsquecimentoActivity({ organizationId: o.id, jobId });
    expect(r.status).toBeNull();
    expect(await retrato()).toBe(antes);
  }, 60_000);
});
