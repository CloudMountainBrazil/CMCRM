import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { PreviaService } from "../../src/modules/privacy/previa.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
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
describe("a) contato exclusivo vazio não apaga nada", () => {
  it("lead de contato compartilhado: conversa com contato em branco fica", async () => {
    const o = await novaOrg();
    const outra = await createSyntheticPerson(o, "Joana Prado", ["geral@exemplo.invalid"]);
    expect(outra).toBeTruthy();
    const lead = randomUUID();
    await sql`insert into leads (id, organization_id, channel_handle, contact_name)
      values (${lead}, ${o.id}, 'geral@exemplo.invalid', 'Maria Silva')`.execute(migrator);
    await sql`insert into communications (organization_id, contact_name, contact_email, contact_phone)
      values (${o.id}, 'Sem contato', '', ''), (${o.id}, 'Sem telefone', null, '')`.execute(
      migrator,
    );
    const pedido = await privacidade().createDataSubjectRequest(tenantOf(o), {
      kind: "esquecimento",
      subjectType: "lead",
      subjectId: lead,
    });
    const previa = await new PreviaService(getAppDb()).esquecimento(tenantOf(o), pedido.id);
    expect(previa.elimina[0]!.quantidade).toBe(0);
    await privacidade().executeForgetRequest(tenantOf(o), pedido.id);
    const n = await sql<{ n: number }>`select count(*)::int n from communications
      where organization_id = ${o.id}`.execute(migrator);
    expect(n.rows[0]!.n).toBe(2);
  });
});

describe("a2) pessoa: valor que não identifica não apaga conversa dos outros", () => {
  async function caso(telefones: string[], deOutras: string) {
    const o = await novaOrg();
    const titular = await createSyntheticPerson(o, "Maria Silva", []);
    await sql`update people set phones = ${telefones}::text[] where id = ${titular}`.execute(
      migrator,
    );
    const outras: string[] = [];
    for (const nome of ["Joana Prado", "Paulo Reis", "Rita Luz"]) {
      const id = await createSyntheticPerson(o, nome, []);
      await sql`update people set phones = ${[deOutras]}::text[] where id = ${id}`.execute(
        migrator,
      );
      outras.push(id);
      await sql`insert into communications (organization_id, person_id, contact_name, contact_phone)
        values (${o.id}, ${id}, ${nome}, ${deOutras})`.execute(migrator);
    }
    await sql`insert into communications (organization_id, contact_name, contact_phone)
      values (${o.id}, 'Sem vínculo', ${deOutras})`.execute(migrator);
    for (const t of telefones) {
      await sql`insert into communications (organization_id, person_id, contact_name, contact_phone)
        values (${o.id}, ${titular}, 'Maria Silva', ${t})`.execute(migrator);
    }
    const pedido = await privacidade().createDataSubjectRequest(tenantOf(o), {
      kind: "esquecimento",
      subjectType: "person",
      subjectId: titular,
    });
    const contar = async () => {
      const r = await sql<{ das: number; todas: number }>`select
        count(*) filter (where person_id = any(${outras}::uuid[])
          or contact_name = 'Sem vínculo')::int as das,
        count(*)::int as todas
        from communications where organization_id = ${o.id}`.execute(migrator);
      return r.rows[0]!;
    };
    const antes = await contar();
    const previa = await new PreviaService(getAppDb()).esquecimento(tenantOf(o), pedido.id);
    await privacidade().executeForgetRequest(tenantOf(o), pedido.id);
    const depois = await contar();
    const r = await sql<{ aviso: string }>`select result->>'podeFicar' as aviso
      from data_subject_requests where id = ${pedido.id}`.execute(migrator);
    return { antes, depois, previa, aviso: r.rows[0]!.aviso };
  }

  it('telefone "": as quatro conversas alheias ficam e a prévia avisa', async () => {
    const c = await caso([""], "");
    expect(c.antes).toEqual({ das: 4, todas: 5 });
    expect(c.previa.elimina[0]!.quantidade).toBe(1);
    expect(c.depois).toEqual({ das: 4, todas: 4 });
    const conta =
      "não são apagadas: 4 (sem vínculo com ninguém: 1; vinculadas a outro cadastro: 3)";
    expect(c.previa.podeFicar!.join(" ")).toContain(conta);
    expect(c.aviso).toContain(conta);
  });

  const RAMAL = "não são apagadas: 4 (sem vínculo com ninguém: 1; vinculadas a outro cadastro: 3)";

  it("ramal de 4 dígitos igual em três pessoas: nada delas sai, e a sem vínculo é contada", async () => {
    const c = await caso(["4321"], "4321");
    expect(c.antes).toEqual({ das: 4, todas: 5 });
    expect(c.previa.elimina[0]!.quantidade).toBe(1);
    expect(c.depois).toEqual({ das: 4, todas: 4 });
    expect(c.previa.podeFicar!.join(" ")).toContain(RAMAL);
    expect(c.aviso).toContain(RAMAL);
  });

  it("telefone completo que é só dela: a conversa dela sem vínculo sai, as outras ficam", async () => {
    const o = await novaOrg();
    const titular = await createSyntheticPerson(o, "Maria Silva", []);
    await sql`update people set phones = ${["11987654321"]}::text[] where id = ${titular}`.execute(
      migrator,
    );
    const outra = await createSyntheticPerson(o, "Joana Prado", []);
    await sql`insert into communications (organization_id, person_id, contact_name, contact_phone)
      values (${o.id}, ${outra}, 'Joana Prado', '11912345678'),
        (${o.id}, null, 'Maria Silva', '11987654321')`.execute(migrator);
    const pedido = await privacidade().createDataSubjectRequest(tenantOf(o), {
      kind: "esquecimento",
      subjectType: "person",
      subjectId: titular,
    });
    await privacidade().executeForgetRequest(tenantOf(o), pedido.id);
    const r = await sql<{ t: string }>`select contact_phone as t from communications
      where organization_id = ${o.id}`.execute(migrator);
    expect(r.rows.map((x) => x.t)).toEqual(["11912345678"]);
  });
});

describe("b) a busca do pedido de titular alcança a pessoa arquivada", () => {
  it("vem com includeArchived e com a data; sem ele, não vem", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, "Carlota Arquivada", []);
    await sql`update people set archived_at = now() where id = ${id}`.execute(migrator);
    const people = new PeopleService(getAppDb(), {} as never);
    const com = await people.list(tenantOf(o), "Carlota", undefined, true);
    expect(com.map((p) => p.id)).toEqual([id]);
    expect(com[0]!.archivedAt).toBeTruthy();
    expect(await people.list(tenantOf(o), "Carlota")).toEqual([]);
  });
});
