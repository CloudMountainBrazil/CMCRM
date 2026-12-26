import { randomUUID } from "node:crypto";
import { sql, type Transaction } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { mascararTrilha, withTenant, type Database } from "db";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

const migrator = getMigratorDb();
const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
}, 300_000);

async function novaOrg(): Promise<SyntheticOrg> {
  const org = await createSyntheticOrg("lote3");
  orgs.push(org.id);
  return org;
}
const privacidade = () =>
  new PrivacyService(getAppDb(), {
    purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
    recordErasure: async () => {},
  } as never);
const comoPrograma = (o: SyntheticOrg, f: (trx: Transaction<Database>) => Promise<unknown>) =>
  withTenant(getAppDb(), tenantOf(o), f);
const tarefa = async (o: SyntheticOrg) =>
  (
    await sql<{ id: string }>`insert into tasks (organization_id, title)
      values (${o.id}, 'valor antigo') returning id`.execute(migrator)
  ).rows[0]!.id;
/** A última linha da trilha desta tarefa: o conteúdo ficou à vista? */
const aVista = async (id: string) => {
  const r = await sql<{ c: string }>`select changes::text c from audit_log
    where entity_table = 'tasks' and entity_id::text = ${id} order by chain_seq desc limit 1`.execute(
    migrator,
  );
  return r.rows[0]!.c.includes("valor novo") && !r.rows[0]!.c.includes("ocultado");
};
const mudar = (id: string) => sql`update tasks set title = 'valor novo' where id = ${id}`;

describe("marca da trilha: a conta do programa não esconde", () => {
  it("a variável de sessão antiga não oculta mais nada", async () => {
    const o = await novaOrg();
    const id = await tarefa(o);
    await comoPrograma(o, async (trx) => {
      await sql`select set_config('cmcrm.erasure_scrub', 'on', true)`.execute(trx);
      await mudar(id).execute(trx);
    });
    expect(await aVista(id)).toBe(true);
  });

  it("ligar sem esquecimento, alvo inexistente e escrita direta são recusados", async () => {
    const o = await novaOrg();
    const x = randomUUID();
    await expect(comoPrograma(o, (trx) => mascararTrilha(trx, true))).rejects.toThrow(/recusada/);
    await expect(
      comoPrograma(o, (trx) => mascararTrilha(trx, true, { tipo: "pedido", id: x, titular: x })),
    ).rejects.toThrow(/recusada/);
    await expect(
      comoPrograma(o, (trx) =>
        sql`insert into erasure_mask_grants (txid, subject_id, kind, ref)
          values (txid_current(), ${x}, 'titular', ${x})`.execute(trx),
      ),
    ).rejects.toThrow(/permission denied|permissão negada/);
    await expect(
      comoPrograma(o, (trx) =>
        sql`insert into erasure_text_jobs (organization_id, subject_kind, subject_id, state)
          values (${o.id}, 'pessoa', ${x}, '{}'::jsonb)`.execute(trx),
      ),
    ).rejects.toThrow(/recusado/);
  });

  it.each(["titular", "pedido"] as const)(
    "abrir (%s) e não anonimizar: o commit recusa e a mudança não fica",
    async (tipo) => {
      const o = await novaOrg();
      const pessoa = await createSyntheticPerson(o, "Maria Silva", []);
      const id = await tarefa(o);
      const ref =
        tipo === "pedido"
          ? (
              await privacidade().createDataSubjectRequest(tenantOf(o), {
                kind: "esquecimento",
                subjectType: "pessoa",
                subjectId: pessoa,
              })
            ).id
          : pessoa;
      await expect(
        comoPrograma(o, async (trx) => {
          await mascararTrilha(trx, true, { tipo, id: ref, titular: pessoa });
          await mudar(id).execute(trx);
        }),
      ).rejects.toThrow(/recusada/);
      const t = await sql<{ title: string }>`select title from tasks where id = ${id}`.execute(
        migrator,
      );
      expect(t.rows[0]!.title).toBe("valor antigo");
    },
  );

  it("pedido inventado como referência é recusado mesmo anonimizando", async () => {
    const o = await novaOrg();
    const pessoa = await createSyntheticPerson(o, "Maria Silva", []);
    await expect(
      comoPrograma(o, async (trx) => {
        await mascararTrilha(trx, true, { tipo: "pedido", id: randomUUID(), titular: pessoa });
        await sql`update people set anonymized_at = now() where id = ${pessoa}`.execute(trx);
      }),
    ).rejects.toThrow(/recusada/);
  });

  it("anonimização e remoção não se desfazem, e o anonimizado não reabre a máscara", async () => {
    const o = await novaOrg();
    const pessoa = await createSyntheticPerson(o, "Maria Silva", []);
    const u = await createSyntheticUser(o, `x-${randomUUID()}@exemplo.invalid`);
    await comoPrograma(o, (trx) => privacidade().anonymizePerson(trx, pessoa));
    await sql`update users set status = 'removido' where id = ${u.id}`.execute(migrator);
    await expect(
      comoPrograma(o, (trx) =>
        sql`update people set anonymized_at = null where id = ${pessoa}`.execute(trx),
      ),
    ).rejects.toThrow(/não se desfazem|nao se desfazem/);
    await expect(
      comoPrograma(o, (trx) =>
        sql`update users set status = 'ativo' where id = ${u.id}`.execute(trx),
      ),
    ).rejects.toThrow(/nao se desfazem/);
    await expect(
      comoPrograma(o, (trx) =>
        mascararTrilha(trx, true, { tipo: "titular", id: pessoa, titular: pessoa }),
      ),
    ).rejects.toThrow(/recusada/);
  });
});
