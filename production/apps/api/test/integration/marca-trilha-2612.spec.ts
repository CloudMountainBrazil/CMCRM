import { randomUUID } from "node:crypto";
import { sql, type Transaction } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { withTenant, type Database } from "db";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** Ataques com a conta do programa, em SQL puro (laudo cmcrm-marca-b95ca95b). */
const migrator = getMigratorDb();
afterAll(async () => {
  await closeTestDbConnections();
}, 60_000);

const novaOrg = () => createSyntheticOrg("marca");
const comoPrograma = (o: SyntheticOrg, f: (trx: Transaction<Database>) => Promise<unknown>) =>
  withTenant(getAppDb(), tenantOf(o), f);
/** Ataque recusado pelo banco também vale: o que se mede é o que ficou na trilha. */
const tentar = (o: SyntheticOrg, f: (trx: Transaction<Database>) => Promise<unknown>) =>
  comoPrograma(o, f).then(
    () => "entrou",
    (e: Error) => `recusado: ${e.message}`,
  );
const tarefa = async (o: SyntheticOrg) =>
  (
    await sql<{ id: string }>`insert into tasks (organization_id, title)
      values (${o.id}, 'valor antigo') returning id`.execute(migrator)
  ).rows[0]!.id;
const mudar = (id: string) => sql`update tasks set title = 'valor novo' where id = ${id}`;
/** Linhas da trilha deste registro que nasceram ocultadas. */
const ocultadas = async (id: string) =>
  Number(
    (
      await sql<{ n: string }>`select count(*)::text n from audit_log
        where entity_id::text = ${id} and changes::text ~ 'ocultado|\\[oculto\\]'`.execute(migrator)
    ).rows[0]!.n,
  );
const pessoaDescartavel = async (trx: Transaction<Database>, o: SyntheticOrg) =>
  (
    await sql<{ id: string }>`insert into people (organization_id, name)
      values (${o.id}, 'Descartavel Ficticia') returning id`.execute(trx)
  ).rows[0]!.id;
const abrir = (trx: Transaction<Database>, p: string) =>
  sql`select erasure_mask_open('titular', ${randomUUID()}, ${p})`.execute(trx);
const anonimizar = (trx: Transaction<Database>, p: string) =>
  sql`update people set anonymized_at = now() where id = ${p}`.execute(trx);
const demanda = async (o: SyntheticOrg, ref: string | null) => {
  const id = randomUUID();
  await migrator.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await sql`insert into presales_demands (id, organization_id, opportunity_id, demand_ref,
        idempotency_key, envelope, delivery_status, sequence, sheet, sent_at)
      values (${id}, ${o.id}, ${randomUUID()}, ${`D-${id.slice(0, 8)}`}, ${randomUUID()},
        '{}'::jsonb, 'falhou', 1, '{}'::jsonb, now())`.execute(trx);
    // `ref` é a coluna que a b95ca95b tinha; sem ela o envelope vai sem referência.
    const comRef = await sql`select 1 from information_schema.columns
      where table_name = 'erasure_demand_envelopes' and column_name = 'ref'`.execute(trx);
    if (ref && comRef.rows.length) {
      await sql`insert into erasure_demand_envelopes (demand_id, organization_id, envelope, ref)
        values (${id}, ${o.id}, '{}'::jsonb, ${ref})`.execute(trx);
    }
  });
  return id;
};
const entregar = (id: string) =>
  sql`update presales_demands set delivery_status = 'entregue' where id = ${id}`;

describe("a conta do programa não oculta a trilha", () => {
  it("A: pessoa descartável anonimizada na mesma transação", async () => {
    const o = await novaOrg();
    const id = await tarefa(o);
    console.log(
      "A",
      await tentar(o, async (trx) => {
        const p = await pessoaDescartavel(trx, o);
        await abrir(trx, p);
        await mudar(id).execute(trx);
        await anonimizar(trx, p);
      }),
    );
    expect(await ocultadas(id)).toBe(0);
  });

  it("B: trabalho não concluído deixa a chave aberta", async () => {
    const o = await novaOrg();
    const id = await tarefa(o);
    let p = "";
    await tentar(o, async (trx) => {
      p = await pessoaDescartavel(trx, o);
      await abrir(trx, p);
      await sql`insert into erasure_text_jobs (organization_id, subject_kind, subject_id, state)
        values (${o.id}, 'pessoa', ${p}, '{}'::jsonb)`.execute(trx);
      await anonimizar(trx, p);
    });
    console.log(
      "B",
      await tentar(o, async (trx) => {
        await abrir(trx, p);
        await mudar(id).execute(trx);
      }),
    );
    expect(await ocultadas(id)).toBe(0);
  });

  it("C: constraints imediatas e entrega convertida em titular", async () => {
    const o = await novaOrg();
    const id = await tarefa(o);
    const d = await demanda(o, randomUUID());
    console.log(
      "C",
      await tentar(o, async (trx) => {
        await sql`set constraints all immediate`.execute(trx);
        await sql`with u as (update presales_demands set delivery_status = 'entregue'
          where id = ${d} returning id)
          select erasure_mask_open('titular', gen_random_uuid(), id) from u`.execute(trx);
        await mudar(id).execute(trx);
      }),
    );
    expect(await ocultadas(id)).toBe(0);
  });

  it("FORJADO: envelope gravado pela conta não oculta a linha da entrega", async () => {
    const o = await novaOrg();
    const d = await demanda(o, null);
    await tentar(o, async (trx) => {
      const p = await pessoaDescartavel(trx, o);
      await abrir(trx, p);
      await sql`insert into erasure_demand_envelopes (demand_id, organization_id, envelope)
        values (${d}, ${o.id}, '{"forjado":true}'::jsonb)`.execute(trx);
      await anonimizar(trx, p);
    });
    // Sem a máscara o primeiro bloco é recusado inteiro: o envelope forjado vai sozinho.
    await tentar(o, (trx) =>
      sql`insert into erasure_demand_envelopes (demand_id, organization_id, envelope)
        values (${d}, ${o.id}, '{"forjado":true}'::jsonb) on conflict do nothing`.execute(trx),
    );
    console.log("FORJADO", await tentar(o, (trx) => entregar(d).execute(trx)));
    expect(await ocultadas(d)).toBe(0);
  });
});
