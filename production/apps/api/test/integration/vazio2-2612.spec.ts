import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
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
import { rodarLimpezaDeTexto } from "../../../../infra/temporal/src/privacy/erasure-text-run.js";

/** O aviso do esquecimento diz a verdade sobre as conversas que ficam (cmcrm-vazio-8152d4ad). */
const migrator = getMigratorDb();
const orgs: string[] = [];
let retencao: Kysely<Database> | undefined;
const retentionDb = () =>
  (retencao ??= createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2)));

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await retencao?.destroy();
  await closeTestDbConnections();
}, 300_000);

const privacidade = () =>
  new PrivacyService(getAppDb(), {
    purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
    recordErasure: async () => {},
  } as never);

const frase = (total: number, soltas: number, deOutro: number) =>
  `não são apagadas: ${total} (sem vínculo com ninguém: ${soltas}; vinculadas a outro cadastro: ${deOutro})`;

async function cenario(emails: (string | null)[], telefones: (string | null)[]) {
  const o = await createSyntheticOrg("vazio2");
  orgs.push(o.id);
  const titular = await createSyntheticPerson(o, "Maria Silva", []);
  await sql`update people set emails = ${emails}::text[], phones = ${telefones}::text[]
    where id = ${titular}`.execute(migrator);
  return { o, titular };
}
async function conversa(
  o: SyntheticOrg,
  personId: string | null,
  email: string | null,
  telefone: string | null,
  n = 1,
) {
  await sql`insert into communications
      (organization_id, person_id, contact_name, contact_email, contact_phone)
    select ${o.id}, ${personId}, 'Contato', ${email}, ${telefone}
    from generate_series(1, ${n}::int)`.execute(migrator);
}
const total = async (o: SyntheticOrg) =>
  (
    await sql<{ n: number }>`select count(*)::int n from communications
      where organization_id = ${o.id}`.execute(migrator)
  ).rows[0]!.n;
async function pedir(o: SyntheticOrg, titular: string) {
  const pedido = await privacidade().createDataSubjectRequest(tenantOf(o), {
    kind: "esquecimento",
    subjectType: "person",
    subjectId: titular,
  });
  const previa = await new PreviaService(getAppDb()).esquecimento(tenantOf(o), pedido.id);
  return { pedido, previa, avisoPrevia: previa.podeFicar!.join(" ") };
}
const resultado = async (id: string) =>
  (
    await sql<{ aviso: string; status: string }>`select result->>'podeFicar' as aviso, status
      from data_subject_requests where id = ${id}`.execute(migrator)
  ).rows[0]!;
async function executar(o: SyntheticOrg, titular: string) {
  const p = await pedir(o, titular);
  await privacidade().executeForgetRequest(tenantOf(o), p.pedido.id);
  return { ...p, aviso: (await resultado(p.pedido.id)).aviso };
}

describe("aviso das conversas que ficam", () => {
  it("A1: telefone só com espaços conta as conversas em branco", async () => {
    const { o, titular } = await cenario([], ["   "]);
    await conversa(o, null, null, "   ", 2);
    await conversa(o, null, null, "");
    await conversa(o, null, null, null);
    const r = await executar(o, titular);
    expect(r.avisoPrevia).toContain(frase(3, 3, 0));
    expect(r.aviso).toContain(frase(3, 3, 0));
    expect(await total(o)).toBe(4);
  });

  it("A2: com mais de 1.000 citações, o aviso do valor em branco fica no resultado", async () => {
    const { o, titular } = await cenario([], [""]);
    await conversa(o, null, null, "", 2);
    await sql`insert into tasks (organization_id, title)
      select ${o.id}, 'Ligar para Maria Silva.' from generate_series(1, 1001)`.execute(migrator);
    const r = await executar(o, titular);
    const job = await sql<{ id: string }>`
      select id from erasure_text_jobs where organization_id = ${o.id}`.execute(migrator);
    expect(job.rows).toHaveLength(1);
    await rodarLimpezaDeTexto(
      getAppDb(),
      retentionDb,
      { organizationId: o.id, jobId: job.rows[0]!.id },
      () => {},
    );
    const fim = await resultado(r.pedido.id);
    expect(fim.status).toBe("concluido");
    expect(r.avisoPrevia).toContain(frase(2, 2, 0));
    expect(fim.aviso).toContain(frase(2, 2, 0));
  }, 300_000);

  it("A3: e-mail e telefone compartilhados dizem quantas conversas ficaram", async () => {
    const email = "geral@exemplo.invalid";
    const fone = "1133334444";
    const { o, titular } = await cenario([email], [fone]);
    const outra = await createSyntheticPerson(o, "Joana Prado", [email]);
    await sql`update people set phones = ${[fone]}::text[] where id = ${outra}`.execute(migrator);
    await conversa(o, null, email, null, 3);
    await conversa(o, null, null, fone, 2);
    await conversa(o, outra, email, null);
    await conversa(o, titular, email, fone);
    const r = await executar(o, titular);
    expect(r.avisoPrevia).toContain(frase(6, 5, 1));
    expect(r.aviso).toContain(frase(6, 5, 1));
    expect(await total(o)).toBe(6);
  });

  it("A4: item nulo nas listas vale como vazio", async () => {
    const { o, titular } = await cenario([null], [null, "11987654321"]);
    await conversa(o, null, "", null);
    await conversa(o, null, null, "11987654321");
    const r = await executar(o, titular);
    expect(r.previa.elimina[0]!.quantidade).toBe(1);
    expect(r.avisoPrevia).toContain(frase(1, 1, 0));
    expect(r.aviso).toContain(frase(1, 1, 0));
    expect(await total(o)).toBe(1);
  });

  it("A5: o aviso não promete o que a tela não faz; sem conversa, diz zero", async () => {
    const com = await cenario([], ["4321"]);
    await conversa(com.o, null, null, "4321");
    const r = await executar(com.o, com.titular);
    expect(r.aviso).toContain("não tem hoje tela para apagar uma conversa");
    expect(r.aviso).not.toContain("esse valor: 1 (decida à mão)");
    const sem = await cenario([], ["4321"]);
    const z = await executar(sem.o, sem.titular);
    expect(z.aviso).toContain("não são apagadas: 0.");
    expect(z.aviso).not.toContain("tela para apagar");
  });
});

describe("A6: a exportação do titular usa a mesma regra do esquecimento", () => {
  async function mensagem(o: SyntheticOrg, personId: string | null, fone: string, corpo: string) {
    await sql`with c as (
        insert into communications (organization_id, person_id, contact_name, contact_phone)
        values (${o.id}, ${personId}, 'Contato', ${fone}) returning id)
      insert into communication_messages (organization_id, communication_id, direction, body)
      select ${o.id}, id, 'inbound', ${corpo} from c`.execute(migrator);
  }
  async function exportar(o: SyntheticOrg, id: string, subjectType: "person" | "lead") {
    const pedido = await privacidade().createDataSubjectRequest(tenantOf(o), {
      kind: "acesso",
      subjectType,
      subjectId: id,
    });
    return new AtendimentoTitularService(getAppDb()).preparar(tenantOf(o), pedido.id);
  }
  const aviso = (total: number, soltas: number, deOutro: number) =>
    `não entram no arquivo: ${total} (sem vínculo com ninguém: ${soltas}; vinculadas a outro cadastro: ${deOutro})`;

  it("ramal igual em três pessoas: não entrega a conversa de outra", async () => {
    const { o, titular } = await cenario([], ["4321"]);
    await mensagem(o, titular, "4321", "DELA-VINCULADA");
    await mensagem(o, null, "4321", "SOLTA-NO-RAMAL");
    for (const nome of ["Joana Prado", "Paulo Reis"]) {
      const id = await createSyntheticPerson(o, nome, []);
      await sql`update people set phones = ${["4321"]}::text[] where id = ${id}`.execute(migrator);
      await mensagem(o, id, "4321", `DE-OUTRA ${nome}`);
    }
    const a = await exportar(o, titular, "person");
    expect(a.conteudo).toContain("DELA-VINCULADA");
    expect(a.conteudo).not.toContain("DE-OUTRA");
    expect(a.conteudo).not.toContain("SOLTA-NO-RAMAL");
    expect(a.avisos.join(" ")).toContain(aviso(3, 1, 2));
  });

  it("o que é dela entra: vinculada, e sem vínculo pelo telefone que só ela tem", async () => {
    const { o, titular } = await cenario([], ["11987654321", "4321"]);
    await mensagem(o, titular, "4321", "DELA-VINCULADA");
    await mensagem(o, null, "11987654321", "DELA-SEM-VINCULO");
    const outra = await createSyntheticPerson(o, "Joana Prado", []);
    await mensagem(o, outra, "11912345678", "DE-OUTRA");
    const a = await exportar(o, titular, "person");
    expect(a.conteudo).toContain("DELA-VINCULADA");
    expect(a.conteudo).toContain("DELA-SEM-VINCULO");
    expect(a.conteudo).not.toContain("DE-OUTRA");
    expect(a.avisos.join(" ")).toContain("não entram no arquivo: 0.");
  });

  it("lead com ramal: a conversa de outra pessoa não vai no arquivo", async () => {
    const o = await createSyntheticOrg("vazio2");
    orgs.push(o.id);
    const lead = randomUUID();
    await sql`insert into leads (id, organization_id, channel_handle, contact_name)
      values (${lead}, ${o.id}, '4321', 'Maria Silva')`.execute(migrator);
    const outra = await createSyntheticPerson(o, "Joana Prado", []);
    await mensagem(o, outra, "4321", "DE-OUTRA");
    const a = await exportar(o, lead, "lead");
    expect(a.conteudo).not.toContain("DE-OUTRA");
    expect(a.avisos.join(" ")).toContain(aviso(1, 0, 1));
  });
});
