import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { PeopleService } from "../../src/modules/people/people.service.js";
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

/** QUALITY 26/12: desfazer ação da IA não devolve dado eliminado nem apaga o que veio depois. */
const migrator = getMigratorDb();
const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
}, 120_000);

const IA = "+55 11 90000-1111";
const ANTES = "+55 11 90000-0000";
const DEPOIS = "+55 11 90000-2222";

async function cenario(): Promise<{ o: SyntheticOrg; id: string }> {
  const o = await createSyntheticOrg("desf2612");
  orgs.push(o.id);
  return { o, id: await createSyntheticPerson(o, "Maria Silva", []) };
}
const gravar = (id: string, phones: string[], title: string | null) =>
  sql`update people set phones = ${phones}::text[], title = ${title} where id = ${id}`.execute(
    migrator,
  );
const ler = async (id: string) =>
  (
    await sql<{ phones: string[]; title: string | null }>`
      select phones, title from people where id = ${id}`.execute(migrator)
  ).rows[0]!;
const desfazer = (o: SyntheticOrg, id: string, p: Record<string, unknown>) =>
  new PeopleService(getAppDb(), {} as never).restoreContactField(tenantOf(o), id, p as never);

describe("desfazer cargo ou telefone", () => {
  it.each(["phone", "title"])("%s: pessoa anonimizada não recebe nada de volta", async (field) => {
    const { o, id } = await cenario();
    await sql`update people set phones = '{}', title = null, anonymized_at = now()
      where id = ${id}`.execute(migrator);
    await expect(
      desfazer(o, id, {
        field,
        previousPhones: [ANTES],
        previousTitle: "Diretor",
        appliedValue: field === "phone" ? IA : "Gerente",
      }),
    ).rejects.toThrow("anonimizado");
    expect(await ler(id)).toEqual({ phones: [], title: null });
  });

  it("telefone: tira só o que a IA somou", async () => {
    const { o, id } = await cenario();
    await gravar(id, [ANTES, IA, DEPOIS], null);
    await desfazer(o, id, { field: "phone", previousPhones: [ANTES], appliedValue: IA });
    expect((await ler(id)).phones).toEqual([ANTES, DEPOIS]);
  });

  it("cargo trocado depois não é sobrescrito; intacto, volta", async () => {
    const { o, id } = await cenario();
    const p = { field: "title", previousTitle: "Analista", appliedValue: "Gerente" };
    await gravar(id, [], "Diretora");
    await expect(desfazer(o, id, p)).rejects.toThrow("alterado depois");
    expect((await ler(id)).title).toBe("Diretora");
    await gravar(id, [], "Gerente");
    await desfazer(o, id, p);
    expect((await ler(id)).title).toBe("Analista");
  });

  it("entrada antiga: contato alterado depois da ação não é tocado", async () => {
    const { o, id } = await cenario();
    const recordedAt = new Date(Date.now() - 60_000);
    await gravar(id, [ANTES, IA, DEPOIS], null);
    await expect(
      desfazer(o, id, { field: "phone", previousPhones: [ANTES], recordedAt }),
    ).rejects.toThrow("alterado depois");
    expect((await ler(id)).phones).toEqual([ANTES, IA, DEPOIS]);
  });
});
