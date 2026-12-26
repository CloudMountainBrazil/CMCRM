import { sql, type Kysely } from "kysely";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import { PreviaService } from "../../src/modules/privacy/previa.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { eraseUserAccount } from "../../src/modules/users-teams/erase-user.js";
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
import { purgeSubjectAuditTrail } from "../../../../infra/temporal/src/privacy/retention-sweep.js";

/** A troca do texto roda sempre no pedido; acima do teto recusa sem mudar nada. */
const NOME = "Beltrana Ficticia";
const TITULO = `Ligar para ${NOME}.`;
const migrator = getMigratorDb();
const orgs: string[] = [];
let retencao: Kysely<Database> | undefined;
const retentionDb = () =>
  (retencao ??= createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2)));
const temporal = {
  purgeSubjectAudit: (organizationId: string, entityIds: string[]) =>
    purgeSubjectAuditTrail({ retentionDb: retentionDb(), organizationId, entityIds }),
  recordErasure: async () => undefined,
};
const svc = () => new PrivacyService(getAppDb(), temporal as never);

afterEach(() => delete process.env.ERASURE_MAX_CITATIONS);
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await retencao?.destroy();
  await closeTestDbConnections();
}, 600_000);

async function cenario(citacoes: number) {
  const o = await createSyntheticOrg("corte");
  orgs.push(o.id);
  const pessoa = await createSyntheticPerson(o, NOME, []);
  await sql`insert into tasks (organization_id, title)
    select ${o.id}, ${TITULO} from generate_series(1, ${citacoes}::int)`.execute(migrator);
  const pedido = await svc().createDataSubjectRequest(tenantOf(o), {
    kind: "esquecimento",
    subjectType: "pessoa",
    subjectId: pessoa,
  });
  return { o, pessoa, pedido: pedido.id };
}
const um = async (q: ReturnType<typeof sql<{ v: string }>>) =>
  (await q.execute(migrator)).rows[0]!.v;
const retrato = async (o: SyntheticOrg) => ({
  tarefas: await um(sql`select md5(coalesce(string_agg(title, '' order by id), '')) v from tasks
    where organization_id = ${o.id}`),
  pessoas: await um(sql`select md5(string_agg(p::text, '' order by id)) v from people p
    where organization_id = ${o.id}`),
  pedidos: await um(sql`select md5(string_agg(d::text, '' order by id)) v
    from data_subject_requests d where organization_id = ${o.id}`),
  trilha: await um(sql`select count(*)::text || md5(string_agg(a::text, '' order by id)) v
    from audit_log a where organization_id = ${o.id}`),
});
const trilhaCom = (o: SyntheticOrg) =>
  um(sql`select count(*)::text v from audit_log a
    where organization_id = ${o.id} and position(${NOME} in a.changes::text) > 0`);
const cadeia = (o: SyntheticOrg) =>
  withTenant(getAppDb(), tenantOf(o), async (trx) => {
    const r = await sql<{ ok: boolean }>`select ok from audit_chain_verify()`.execute(trx);
    expect(r.rows[0]!.ok).toBe(true);
  });
const previa = (o: SyntheticOrg, pedido: string) =>
  new PreviaService(getAppDb()).esquecimento(tenantOf(o), pedido);

describe.runIf(process.env.MEDIR)("medida do pedido inteiro", () => {
  it.each((process.env.MEDIR ?? "").split(",").map(Number))(
    "%i citações",
    async (n) => {
      process.env.ERASURE_MAX_CITATIONS = "1000000000";
      const c = await cenario(n);
      let t = Date.now();
      await previa(c.o, c.pedido);
      const tPrevia = Date.now() - t;
      t = Date.now();
      await svc().executeForgetRequest(tenantOf(c.o), c.pedido);
      console.log(`MEDIDA n=${n} previa_ms=${tPrevia} pedido_ms=${Date.now() - t}`);
      expect(await trilhaCom(c.o)).toBe("0");
    },
    900_000,
  );
});

describe.skipIf(process.env.MEDIR)("corte do esquecimento", () => {
  it("abaixo do teto: conclui no pedido, trilha já oculta, outra empresa intacta", async () => {
    const vizinha = await cenario(3);
    const antesDaVizinha = await retrato(vizinha.o);
    const c = await cenario(1_100);
    expect((await previa(c.o, c.pedido)).recusa).toBeNull();
    const r = await svc().executeForgetRequest(tenantOf(c.o), c.pedido);
    expect(r.status).toBe("concluido");
    expect(await trilhaCom(c.o)).toBe("0");
    expect(
      await um(sql`select count(*)::text v from tasks
        where organization_id = ${c.o.id} and position(${NOME} in title) > 0`),
    ).toBe("0");
    expect(
      await um(sql`select count(*)::text v from erasure_text_jobs
        where organization_id = ${c.o.id}`),
    ).toBe("0");
    expect(await retrato(vizinha.o)).toEqual(antesDaVizinha);
    await cadeia(c.o);
  }, 120_000);

  it("no teto passa; um acima recusa na prévia e no pedido, sem mudar nada", async () => {
    const c = await cenario(20);
    process.env.ERASURE_MAX_CITATIONS = "20";
    expect((await previa(c.o, c.pedido)).recusa).toBeNull();
    process.env.ERASURE_MAX_CITATIONS = "19";
    expect((await previa(c.o, c.pedido)).recusa).toContain("mais de 19 registros");
    const antes = await retrato(c.o);
    await expect(svc().executeForgetRequest(tenantOf(c.o), c.pedido)).rejects.toThrow(
      "Nada foi alterado",
    );
    await expect(svc().anonymizeContact(tenantOf(c.o), "pessoa", c.pessoa)).rejects.toThrow(
      "Nada foi alterado",
    );
    expect(await retrato(c.o)).toEqual(antes);
  }, 60_000);

  it("remoção de usuário acima do teto: recusa e a conta fica como estava", async () => {
    const c = await cenario(5);
    const u = await createSyntheticUser(c.o, "corte.usuario@exemplo.invalid");
    await sql`update users set name = ${NOME} where id = ${u.id}`.execute(migrator);
    await sql`delete from data_subject_requests where id = ${c.pedido}`.execute(migrator);
    await sql`update people set name = 'Outra Ficticia' where id = ${c.pessoa}`.execute(migrator);
    process.env.ERASURE_MAX_CITATIONS = "4";
    const conta = () => um(sql`select md5(x::text) v from users x where x.id = ${u.id}`);
    const antes = await conta();
    await expect(
      withTenant(getAppDb(), tenantOf(c.o), (trx) =>
        eraseUserAccount(trx, {
          organizationId: c.o.id,
          userId: u.id,
          actorUserId: null,
          replacementManagerId: null,
        }),
      ),
    ).rejects.toThrow("Nada foi alterado");
    expect(await conta()).toBe(antes);
  }, 60_000);

  it("queda no meio da troca: tudo volta", async () => {
    const c = await cenario(700);
    const antes = await retrato(c.o);
    await sql`create function corte_queda() returns trigger language plpgsql as $$
      begin raise exception 'queda no meio'; end $$`.execute(migrator);
    try {
      // Cai só no registro 600: o lote anterior já tinha sido trocado dentro da transação.
      const alvo = await um(sql`select id::text v from tasks
        where organization_id = ${c.o.id} order by id offset 600 limit 1`);
      await sql`create trigger corte_queda before update on tasks for each row
        when (old.id = ${sql.lit(alvo)}::uuid) execute function corte_queda()`.execute(migrator);
      await expect(svc().executeForgetRequest(tenantOf(c.o), c.pedido)).rejects.toThrow(
        "queda no meio",
      );
    } finally {
      await sql`drop trigger if exists corte_queda on tasks`.execute(migrator);
      await sql`drop function corte_queda()`.execute(migrator);
    }
    expect(await retrato(c.o)).toEqual(antes);
  }, 90_000);

  it("ocultação falha no meio: nada dela fica pela metade e repetir conclui", async () => {
    const c = await cenario(300);
    // A falha é dentro do banco, numa linha do meio, já com outras ocultadas na mesma transação.
    const alvo = await um(sql`select id::text v from audit_log
      where organization_id = ${c.o.id} and entity_table = 'tasks' order by id offset 150 limit 1`);
    await sql`create function corte_oculta() returns trigger language plpgsql as $$
      begin raise exception 'queda na ocultacao'; end $$`.execute(migrator);
    try {
      await sql`create trigger corte_oculta before update on audit_log for each row
        when (old.id = ${sql.lit(alvo)}::uuid) execute function corte_oculta()`.execute(migrator);
      const executar = () => svc().executeForgetRequest(tenantOf(c.o), c.pedido);
      await expect(executar()).rejects.toThrow("Repita a execução");
      const parado = await trilhaCom(c.o);
      expect(Number(parado)).toBeGreaterThanOrEqual(600);
      expect(await um(sql`select status v from data_subject_requests where id = ${c.pedido}`)).toBe(
        "pendente",
      );
      await expect(executar()).rejects.toThrow("Repita a execução");
      expect(await trilhaCom(c.o)).toBe(parado);
    } finally {
      await sql`drop trigger if exists corte_oculta on audit_log`.execute(migrator);
      await sql`drop function corte_oculta()`.execute(migrator);
    }
    process.env.ERASURE_MAX_CITATIONS = "1";
    expect((await previa(c.o, c.pedido)).recusa).toBeNull();
    const r = await svc().executeForgetRequest(tenantOf(c.o), c.pedido);
    expect(r.status).toBe("concluido");
    expect(await trilhaCom(c.o)).toBe("0");
    await cadeia(c.o);
  }, 120_000);
});
