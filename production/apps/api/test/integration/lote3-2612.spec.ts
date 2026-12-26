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
