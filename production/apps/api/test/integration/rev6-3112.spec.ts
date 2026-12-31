import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, TEXTO_ILEGIVEL, type Database } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import type { InboxDto } from "../../src/modules/radar/supplier-inlet.js";
import { SupplierService } from "../../src/modules/radar/supplier.service.js";
import { TeamInboxService } from "../../src/modules/team-inbox/team-inbox.service.js";
import { purgeSubjectAuditTrail } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** CMCRM-FECHAREV6: revisão 6. Dado fictício. */
const migrator = getMigratorDb();
const db = getAppDb();
let retencao: Kysely<Database> | undefined;
const retentionDb = () =>
  (retencao ??= createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2)));
/** A ocultação de verdade, com o papel de retenção. */
const temporal = {
  purgeSubjectAudit: (organizationId: string, entityIds: string[], extra: object = {}) =>
    purgeSubjectAuditTrail({ retentionDb: retentionDb(), organizationId, entityIds, ...extra }),
  recordErasure: async () => undefined,
};
const privacidade = new PrivacyService(db, temporal as never);
const atendimento = new AtendimentoTitularService(db);
const leads = new LeadsService(
  db,
  new OpportunitiesService(db, {} as never, {} as never),
  {} as never,
);
const fornecedores = new SupplierService(db, leads);

const orgs: SyntheticOrg[] = [];
let org: SyntheticOrg;
let admin: SyntheticUser;
let vendedor: SyntheticUser;

const rodar = (q: { execute(d: typeof migrator): Promise<unknown> }) => q.execute(migrator);
const um = async <T>(q: { execute(d: typeof migrator): Promise<{ rows: T[] }> }) =>
  (await q.execute(migrator)).rows[0]!;
const de = (u: SyntheticUser) => tenantOf(org, u);

beforeAll(async () => {
  org = await createSyntheticOrg("rev6");
  orgs.push(org);
  admin = await createSyntheticUser(org, `a-${randomUUID()}@exemplo.invalid`, "org_admin");
  vendedor = await createSyntheticUser(org, `v-${randomUUID()}@exemplo.invalid`, "org_admin");
}, 60_000);
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await retencao?.destroy();
  await closeTestDbConnections();
});

/** Carta da equipe que não abre (chave perdida). */
async function cartaIlegivel() {
  await new TeamInboxService(db).send(de(vendedor), {
    peer: admin.id,
    requestId: randomUUID(),
    text: "carta inventada",
  } as never);
  const { id } = await um(
    sql<{ id: string }>`select id from team_letters where organization_id = ${org.id}
      order by seq desc limit 1`,
  );
  await rodar(
    sql`update team_letters set envelope = ${randomBytes(60).toString("base64")} where id = ${id}`,
  );
  return id;
}

const naTrilha = async (trecho: string) =>
  Number(
    (
      await um(sql<{ n: string }>`select count(*)::text n from audit_log
        where organization_id = ${org.id} and position(lower(${trecho}) in lower(changes::text)) > 0`)
    ).n,
  );
const termos = async (sujeito: string) =>
  Number(
    (
      await um(sql<{ n: string }>`select count(*)::text n from erasure_mask_terms
        where subject_id = ${sujeito}`)
    ).n,
  );
const trabalho = (sujeito: string) =>
  um(sql<{ id: string; status: string; spec: unknown }>`select id, status, spec
    from erasure_text_jobs where subject_id = ${sujeito}`);

async function esquecer(nome: string) {
  const pessoa = await createSyntheticPerson(org, nome, [`${randomUUID()}@exemplo.invalid`]);
  const pedido = await privacidade.createDataSubjectRequest(de(admin), {
    kind: "esquecimento",
    subjectType: "pessoa",
    subjectId: pessoa,
  });
  await privacidade.executeForgetRequest(de(admin), pedido.id);
  return { pessoa, pedido: pedido.id, job: (await trabalho(pessoa)).id };
}

describe("M2: a trilha é ocultada de novo quando a troca continua", () => {
  it("o que a volta seguinte grava na trilha sai, e os termos guardados também", async () => {
    const carta = await cartaIlegivel();
    const { pessoa, job } = await esquecer("Doralice Seisqui");
    expect(await naTrilha("Doralice Seisqui")).toBe(0);
    expect(await termos(pessoa)).toBe(1);
    await expect(sql`select 1 from erasure_mask_terms`.execute(db)).rejects.toThrow(
      /permission denied/,
    );

    // Alguém anota o nome depois: a troca seguinte grava o valor antigo na trilha.
    await rodar(sql`insert into tasks (organization_id, title)
      values (${org.id}, 'Ligar para Doralice Seisqui hoje')`);
    expect(await naTrilha("Doralice Seisqui")).toBeGreaterThan(0);

    // Ainda sem a chave: não conclui, mas já oculta; os termos ficam para a próxima.
    expect((await privacidade.continuarTroca(de(admin), job))!.status).toBe("incompleto");
    expect(await naTrilha("Doralice Seisqui")).toBe(0);
    expect(await termos(pessoa)).toBe(1);

    // Duas voltas seguidas continuam ocultando.
    await rodar(sql`insert into tasks (organization_id, title)
      values (${org.id}, 'Visitar Doralice Seisqui')`);
    await rodar(sql`delete from team_letters where id = ${carta}`);
    expect((await privacidade.continuarTroca(de(admin), job))!.status).toBe("concluido");
    expect(await naTrilha("Doralice Seisqui")).toBe(0);
    expect(await termos(pessoa)).toBe(0);
    expect((await trabalho(pessoa)).spec).toBeNull();
  });
});

describe("M1: encerrar a troca presa em registro que não abre", () => {
  it("fecha com motivo sem o titular, apaga o que se procurava e encerra o pedido", async () => {
    const carta = await cartaIlegivel();
    const { pessoa, pedido, job } = await esquecer("Eulalia Seisqui");
    const motivo = await privacidade.motivoDoEncerramento(
      de(admin),
      job,
      "Chave perdida; pedido de Eulalia Seisqui.",
    );
    expect(motivo).not.toContain("Eulalia");
    const duas = await Promise.allSettled([
      privacidade.encerrarTroca(de(admin), job, motivo),
      privacidade.encerrarTroca(de(admin), job, motivo),
    ]);
    expect(duas.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await trabalho(pessoa)).toMatchObject({ status: "concluido", spec: null });
    expect(await termos(pessoa)).toBe(0);
    const fim = await um(sql<{ status: string; result: unknown }>`
      select status, result from data_subject_requests where id = ${pedido}`);
    expect(fim.status).toBe("concluido");
    expect(JSON.stringify(fim.result)).toContain("encerrado(s) sem conferência");
    // Uma linha só por lugar: a de "ilegível" dá vez à de "encerrado".
    expect(JSON.stringify(fim.result)).not.toContain("ilegível(is), sem conferência");
    const [t] = (await privacidade.listarTrocas(de(admin))).filter((x) => x.id === job);
    expect(t).toMatchObject({ parado: false, encerrado: { motivo } });
    // Continuar depois de encerrado não reabre.
    await expect(privacidade.continuarTroca(de(admin), job)).rejects.toThrow(/Não há troca/);
    expect(await naTrilha("Eulalia Seisqui")).toBe(0);
    await rodar(sql`delete from team_letters where id = ${carta}`);
  });

  it("recusa a troca que ainda pode andar e a de outra organização", async () => {
    const carta = await cartaIlegivel();
    const { job } = await esquecer("Filomena Seisqui");
    const outra = await createSyntheticOrg("rev6b");
    orgs.push(outra);
    const alheio = await createSyntheticUser(
      outra,
      `x-${randomUUID()}@exemplo.invalid`,
      "org_admin",
    );
    await expect(
      privacidade.motivoDoEncerramento(tenantOf(outra, alheio), job, "motivo qualquer"),
    ).rejects.toThrow(/Não há troca/);
    await expect(
      privacidade.encerrarTroca(tenantOf(outra, alheio), job, "motivo qualquer"),
    ).rejects.toThrow(/Só se encerra/);
    // Anotado depois da troca: ainda há citação, não se encerra.
    await rodar(sql`insert into tasks (organization_id, title)
      values (${org.id}, 'Ligar para Filomena Seisqui')`);
    await expect(privacidade.encerrarTroca(de(admin), job, "motivo qualquer")).rejects.toThrow(
      /Só se encerra/,
    );
    await rodar(sql`update erasure_text_jobs set status = 'falhou' where id = ${job}`);
    await expect(privacidade.encerrarTroca(de(admin), job, "motivo qualquer")).rejects.toThrow(
      /Só se encerra/,
    );
    await rodar(sql`delete from team_letters where id = ${carta}`);
  });
});

describe("B1: mensagem de negócio que não abre segura o pedido de acesso", () => {
  it("conta e não conclui", async () => {
    const etapa = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Empresa Inventada Seis");
    const opp = await createSyntheticOpportunity(org, empresa, etapa, "Negócio seis");
    const { id: conversa } = await um(sql<{ id: string }>`
      insert into opportunity_message_threads (organization_id, opportunity_id)
      values (${org.id}, ${opp}) returning id`);
    await rodar(sql`insert into opportunity_messages (organization_id, thread_id, opportunity_id,
        sender_side, sender_user_id, sender_display_name, body, cifra_chave)
      values (${org.id}, ${conversa}, ${opp}, 'comercial', ${admin.id}, 'Admin',
        ${randomBytes(60).toString("base64")}, 't1')`);
    const pessoa = await createSyntheticPerson(org, "Gilda Seisqui", ["gilda@exemplo.invalid"]);
    const pedido = await privacidade.createDataSubjectRequest(de(admin), {
      kind: "acesso",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    const arquivo = await atendimento.preparar(de(admin), pedido.id);
    expect(arquivo.avisos.join(" ")).toContain("1 mensagem(ns) de conversas de negócio");
    expect(arquivo.conteudo).not.toContain(TEXTO_ILEGIVEL);
    const entregue = await atendimento.entregar(de(admin), pedido.id, {
      forma: "email",
      resposta: "Arquivo entregue ao titular.",
    } as never);
    expect(entregue.status).toBe("pendente");
    await rodar(sql`delete from opportunity_messages where thread_id = ${conversa}`);
  });
});

describe("B3: oportunidade fechada ainda diz quem atende", () => {
  it("o evento seguinte vai ao dono dela, não ao dono da conta", async () => {
    const cnpj = "05816630000152";
    const endereco = `seis-${org.id.slice(0, 8)}@exemplo.test`;
    await fornecedores.save(de(admin), {
      address: endereco,
      domains: ["portal.test"],
      enabled: true,
    } as InboxDto);
    const conta = await createSyntheticCompany(org, "Órgão Inventado Seis");
    await rodar(
      sql`update companies set tax_id = ${cnpj}, owner_user_id = ${admin.id} where id = ${conta}`,
    );
    const receber = (kind: string) => {
      const fields = {
        cnpj,
        process: "660/2030",
        lot: "1",
        kind,
        revision: "1",
        title: "Compra inventada",
        deadline: "2030-03-01T14:00:00-03:00",
      };
      return fornecedores.receive(org.id, {
        recipient: endereco,
        domain: "portal.test",
        senderDomain: "portal.test",
        messageHash: createHash("sha256").update(JSON.stringify(fields)).digest("hex"),
        fields,
        attachments: [],
      });
    };
    const daFila = async (kind: string) =>
      (await fornecedores.list(de(admin))).items.find((e) => e.kind === kind)!;
    await receber("documentos");
    const etapa = await createSyntheticPipelineStage(org);
    const opp = await createSyntheticOpportunity(org, conta, etapa, "Negócio a fechar");
    await rodar(sql`update opportunities set owner_user_id = ${vendedor.id} where id = ${opp}`);
    await fornecedores.decide(de(admin), (await daFila("documentos")).id, true, opp);
    await rodar(sql`update opportunities set status = 'perdida' where id = ${opp}`);
    await receber("status");
    const { owner_id } = await um(sql<{ owner_id: string }>`select owner_id from supplier_events
      where organization_id = ${org.id} and proposal->>'kind' = 'status'`);
    expect(owner_id).toBe(vendedor.id);
  });
});

describe("PUBDEV: acesso preso em registro que não abre encerra com motivo", () => {
  const pedir = async () => {
    const dono = await createSyntheticUser(org, `t-${randomUUID()}@exemplo.invalid`, "org_admin");
    await new TeamInboxService(db).send(de(dono), {
      peer: admin.id,
      requestId: randomUUID(),
      text: "carta do titular",
    } as never);
    const carta = await um(
      sql<{ id: string; envelope: string }>`select id, envelope from team_letters
        where organization_id = ${org.id} order by seq desc limit 1`,
    );
    await rodar(
      sql`update team_letters set envelope = ${randomBytes(60).toString("base64")}
        where id = ${carta.id}`,
    );
    const pedido = await privacidade.createDataSubjectRequest(de(admin), {
      kind: "acesso",
      subjectType: "usuario",
      subjectId: dono.id,
    });
    return { dono, carta, id: pedido.id };
  };
  const entregar = (id: string) =>
    atendimento.entregar(de(admin), id, {
      forma: "pessoalmente",
      resposta: "Arquivo entregue em mãos.",
    });
  const encerrar = (id: string) =>
    atendimento.encerrarSemAbrir(de(admin), id, "A chave antiga foi perdida.");

  it("só depois de avisar o titular no arquivo; uma vez só, mesmo com duas pessoas", async () => {
    const { id } = await pedir();
    await expect(encerrar(id)).rejects.toMatchObject({ status: 409 });
    const arquivo = await atendimento.preparar(de(admin), id);
    expect(arquivo.conteudo).toContain("O que não foi possível abrir");
    expect(arquivo.conteudo).toContain("Mensagens que você escreveu para a equipe");
    await expect(encerrar(id)).rejects.toMatchObject({ status: 409 });
    expect((await entregar(id)).status).toBe("pendente");
    const duas = await Promise.allSettled([encerrar(id), encerrar(id)]);
    expect(duas.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const linha = await um(
      sql<{
        status: string;
        result: { encerramento: { motivo: string; semAbrir: Record<string, number> } };
      }>`select status, result from data_subject_requests where id = ${id}`,
    );
    expect(linha.status).toBe("concluido");
    expect(linha.result.encerramento.motivo).toBe("A chave antiga foi perdida.");
    expect(Object.values(linha.result.encerramento.semAbrir)).toEqual([1]);
    await expect(atendimento.preparar(de(admin), id)).rejects.toMatchObject({ status: 400 });
  });

  it("recusa se a chave voltou, se é de outra organização e se o motivo tem dado do titular", async () => {
    const { id, carta, dono } = await pedir();
    await atendimento.preparar(de(admin), id);
    await entregar(id);
    for (const motivo of ["curto", `chave do ${dono.email} perdida`]) {
      await expect(atendimento.motivoDoEncerramento(de(admin), id, motivo)).rejects.toMatchObject({
        status: 400,
      });
    }
    const outra = await createSyntheticOrg("rev6-acesso");
    orgs.push(outra);
    const alheio = await createSyntheticUser(
      outra,
      `o-${randomUUID()}@exemplo.invalid`,
      "org_admin",
    );
    await expect(
      atendimento.encerrarSemAbrir(tenantOf(outra, alheio), id, "A chave antiga foi perdida."),
    ).rejects.toMatchObject({ status: 404 });
    await rodar(sql`update team_letters set envelope = ${carta.envelope} where id = ${carta.id}`);
    await expect(encerrar(id)).rejects.toMatchObject({ status: 409 });
  });

  it("arquivo entregue antes desta regra não encerra: prepara e entrega de novo", async () => {
    const { id } = await pedir();
    await atendimento.preparar(de(admin), id);
    await entregar(id);
    await rodar(
      sql`update data_subject_requests set result = result #- '{preparado,semAbrir}'
        where id = ${id}`,
    );
    await expect(encerrar(id)).rejects.toMatchObject({ status: 409 });
  });
});
