import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cifrarTexto, decifrarTexto, withTenant } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { textoLimpo, type InboxDto } from "../../src/modules/radar/supplier-inlet.js";
import { SupplierService } from "../../src/modules/radar/supplier.service.js";
import { SearchService } from "../../src/modules/search/search.service.js";
import { propostaLiberada } from "../../src/modules/value-trail/value-lock.js";
import { runRetentionSweep } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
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

/** CMCRM-FECHAREV4: prova pela tela 2 e revisão 4. Dado fictício. */
const migrator = getMigratorDb();
const db = getAppDb();
const opps = new OpportunitiesService(db, {} as never, {} as never);
const leads = new LeadsService(db, opps, {} as never);
const fornecedores = new SupplierService(db, leads);
const orgs: SyntheticOrg[] = [];
let org: SyntheticOrg;
let admin: SyntheticUser;
let vendedor: SyntheticUser;
let colega: SyntheticUser;

const um = async <T>(q: { execute(d: typeof migrator): Promise<{ rows: T[] }> }) =>
  (await q.execute(migrator)).rows[0]!;
const de = (u: SyntheticUser) => tenantOf(org, u);

beforeAll(async () => {
  org = await createSyntheticOrg("rev4");
  orgs.push(org);
  admin = await createSyntheticUser(org, `a-${randomUUID()}@exemplo.invalid`, "org_admin");
  const { id: perfil } = await um(
    sql<{ id: string }>`insert into permission_profiles
        (organization_id, slug, name, capabilities, is_system, data_scope)
      values (${org.id}, 'executivo-comercial', 'Executivo', '["business.write"]', false, 'own')
      returning id`,
  );
  const executivo = async () => {
    const u = await createSyntheticUser(org, `v-${randomUUID()}@exemplo.invalid`, "member");
    await sql`update users set permission_profile_id = ${perfil} where id = ${u.id}`.execute(
      migrator,
    );
    return u;
  };
  vendedor = await executivo();
  colega = await executivo();
});
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});

describe("1. licitação repetida leva ao lead existente", () => {
  const bid = { orgao: "Secretaria Inventada", processo: "INV/2030-1", numero: "11", ano: 2030 };
  const criar = (u: SyntheticUser) =>
    leads.create(
      de(u),
      { origin: "manual", channelHandle: "telefone", ownerUserId: u.id, bid },
      u.email,
    );
  const recusa = async (u: SyntheticUser) =>
    criar(u).then(
      () => {
        throw new Error("criou o segundo lead");
      },
      (e: { response: { message: string; candidates: { leadId?: string }[] } }) => e.response,
    );

  it("o lote de outro dono não esconde o link; sem acesso, diz com quem falar", async () => {
    const lead = await criar(vendedor);
    // Lote separado para o colega, na mesma licitação.
    await sql`with l as (insert into leads (organization_id, origin, channel_handle, owner_user_id)
          values (${org.id}, 'licitacao', 'lote', ${colega.id}) returning id),
        t as (insert into bid_lots (organization_id, bid_id, lot, title)
          select ${org.id}, bid_id, '2', 'Lote inventado' from bid_leads where lead_id = ${lead.id}
          returning id, bid_id)
      insert into bid_leads (organization_id, bid_id, lot_id, lead_id, separation_reason, separated_by)
        select ${org.id}, t.bid_id, t.id, l.id, 'outro time', ${admin.id} from t, l`.execute(
      migrator,
    );
    const doDono = await recusa(vendedor);
    expect(doDono.candidates[0]!.leadId).toBe(lead.id);
    expect(doDono.message).toContain("Abra o lead existente");
    const doColega = await recusa(colega);
    expect(doColega.candidates[0]!.leadId).toBeUndefined();
    const nome = await um(sql<{ name: string }>`select name from users where id = ${vendedor.id}`);
    expect(doColega.message).toContain(`Fale com ${nome.name}`);
  });
});

describe("3. trecho do nome, sem acento", () => {
  it("'Sanea' e 'aguas' acham pela busca global; '%' é texto", async () => {
    const id = await createSyntheticCompany(org, "Companhia de Saneamento de Águas Inventada");
    const busca = new SearchService(db);
    const achou = async (q: string) =>
      JSON.stringify(await busca.search(de(admin), admin.email, q)).includes(id);
    expect(await achou("Sanea")).toBe(true);
    expect(await achou("aguas sanea")).toBe(true);
    expect(await achou("Sanea inexistente")).toBe(false);
    expect(await achou("%%")).toBe(false);
  });
});

describe("2. caixa de fornecedores", () => {
  const CNPJ = "05816630000152";
  let empresa: string;
  let address: string;
  beforeAll(async () => {
    address = `portais-${org.id.slice(0, 8)}@exemplo.test`;
    await fornecedores.save(de(admin), {
      address,
      domains: ["portal.test"],
      enabled: true,
    } as InboxDto);
    empresa = await createSyntheticCompany(org, "Órgão Inventado da Caixa");
    await sql`update companies set tax_id = ${CNPJ}, owner_user_id = ${vendedor.id}
      where id = ${empresa}`.execute(migrator);
  });
  const receber = (processo: string, extra: Record<string, unknown> = {}, body?: string) => {
    const fields = {
      cnpj: CNPJ,
      process: processo,
      lot: "1",
      kind: "convite",
      revision: "1",
      title: `Compra inventada ${processo}`,
      deadline: "2030-03-01T14:00:00-03:00",
      ...extra,
    };
    return fornecedores.receive(org.id, {
      recipient: address,
      domain: "portal.test",
      senderDomain: "portal.test",
      messageHash: createHash("sha256").update(JSON.stringify(fields)).digest("hex"),
      fields,
      attachments: [],
      body,
    });
  };
  const evento = async (processo: string) =>
    (await fornecedores.list(de(vendedor))).items.find((e) => e.process === processo)!;

  it("texto limpo, sem marca de imagem nem controle", () => {
    expect(textoLimpo("Oi\r\n\r\n\r\n\r\n[cid:logo@x]fim \u0007\t ")).toBe("Oi\n\nfim");
    expect(textoLimpo("  ")).toBeUndefined();
  });

  it("o corpo aparece na fila e o lead criado leva a empresa do CNPJ", async () => {
    await receber("1/2030", {}, "Convite para a compra.");
    const e = await evento("1/2030");
    expect(e.body).toBe("Convite para a compra.");
    const r = await fornecedores.decide(de(vendedor), e.id, true);
    expect(r.taskId).toBeTruthy();
    const lead = await um(
      sql<{ c: string }>`select converted_company_id as c from leads where id = ${r.leadId}`,
    );
    expect(lead.c).toBe(empresa);
    // Repetir devolve a mesma tarefa.
    expect((await fornecedores.decide(de(vendedor), e.id, true)).taskId).toBe(r.taskId);
  });

  it("vincula direto, sem lead; alheia não; a mensagem seguinte segue a oportunidade", async () => {
    const etapa = await createSyntheticPipelineStage(org);
    const de1 = async (u: SyntheticUser) => {
      const id = await createSyntheticOpportunity(org, empresa, etapa, `Negócio ${u.id}`);
      await sql`update opportunities set owner_user_id = ${u.id} where id = ${id}`.execute(
        migrator,
      );
      return id;
    };
    const minha = await de1(vendedor);
    const alheia = await de1(colega);
    await receber("2/2030");
    const e = await evento("2/2030");
    await expect(fornecedores.decide(de(vendedor), e.id, true, alheia)).rejects.toThrow("carteira");
    const r = await fornecedores.decide(de(vendedor), e.id, true, minha);
    expect(r.leadId).toBeNull();
    const tarefa = await um(
      sql<{ o: string }>`select opportunity_id as o from tasks where id = ${r.taskId}`,
    );
    expect(tarefa.o).toBe(minha);
    await receber("2/2030", { kind: "prazo", revision: "2", deadline: "2030-04-01T10:00:00Z" });
    expect((await evento("2/2030")).opportunityId).toBe(minha);
  });

  it("retenção preserva só o evento aprovado de situação ou prazo", async () => {
    const bid = await um(
      sql<{ id: string }>`insert into bids (organization_id, agency_name, year, process)
        values (${org.id}, 'Órgão', 2030, ${randomUUID()}) returning id`,
    );
    const novo = async (kind: string, state: string) =>
      (
        await um(
          sql<{ id: string }>`insert into supplier_events
              (organization_id, bid_id, dedupe, fingerprint, proposal, state, created_at, decided_at)
            values (${org.id}, ${bid.id}, ${randomUUID()}, 'f', ${JSON.stringify({ kind })}::jsonb,
              ${state}, now() - interval '40 days', now() - interval '40 days') returning id`,
        )
      ).id;
    const fica = await novo("cancelamento", "approved");
    const saem = [await novo("cancelamento", "rejected"), await novo("documentos", "approved")];
    await sql`insert into data_retention_policies (organization_id, data_type, retention_days, enabled)
      values (${org.id}, 'supplier_events', 30, true)`.execute(migrator);
    expect((await runRetentionSweep({ db, organizationId: org.id })).errors).toEqual([]);
    const { rows } = await sql<{ id: string }>`select id from supplier_events
      where id in (${sql.join([fica, ...saem])})`.execute(migrator);
    expect(rows.map((r) => r.id)).toEqual([fica]);
  });
});

describe("revisão 4: a mesma queda já justificou um lote", () => {
  it("mostra a queda e o lote já separado", async () => {
    const empresa = await createSyntheticCompany(org, "Cliente da queda");
    const etapa = await createSyntheticPipelineStage(org);
    const opp = await createSyntheticOpportunity(org, empresa, etapa, "Negócio com proposta");
    const proposta = async (n: number, total: number) => {
      const d = await um(
        sql<{ id: string }>`insert into presales_demands
            (organization_id, opportunity_id, company_id, demand_ref, sequence, idempotency_key,
             sent_by_user_id, sent_at, envelope, sheet)
          values (${org.id}, ${opp}, ${empresa}, ${randomUUID()}, ${n}, ${randomUUID()}, ${admin.id},
            now(), '{}', '{}') returning id`,
      );
      const p = await um(
        sql<{ id: string }>`insert into proposals
            (organization_id, opportunity_id, version, status, currency, total_value, origin)
          values (${org.id}, ${opp}, ${n}, 'enviada', 'BRL', ${total}, 'presales') returning id`,
      );
      await sql`insert into presales_proposal_provenance
          (organization_id, proposal_id, demand_id, presales_proposal_id, presales_version,
           presales_status)
        values (${org.id}, ${p.id}, ${d.id}, ${"prop-" + n}, ${n}, 'sent')`.execute(migrator);
    };
    await proposta(1, 150);
    await proposta(2, 100);
    const ler = () => withTenant(db, de(admin), (trx) => propostaLiberada(trx, opp));
    expect(await ler()).toMatchObject({ queda: 50, jaJustificou: [] });
    const bid = await um(
      sql<{ id: string }>`insert into bids (organization_id, agency_name, year, process)
        values (${org.id}, 'Órgão', 2030, ${randomUUID()}) returning id`,
    );
    await sql`with l as (insert into leads (organization_id, origin, channel_handle, status,
          converted_company_id, converted_opportunity_id)
        values (${org.id}, 'licitacao', 'o', 'convertido', ${empresa}, ${opp}) returning id)
      insert into bid_leads (organization_id, bid_id, lead_id) select ${org.id}, ${bid.id}, id from l`.execute(
      migrator,
    );
    await sql`with t as (insert into bid_lots (organization_id, bid_id, lot, title)
          values (${org.id}, ${bid.id}, '3', 'x') returning id),
        l as (insert into leads (organization_id, origin, channel_handle)
          values (${org.id}, 'licitacao', 'l3') returning id)
      insert into bid_leads (organization_id, bid_id, lot_id, lead_id, separation_reason, separated_by)
        select ${org.id}, ${bid.id}, t.id, l.id, 'm', ${admin.id} from t, l`.execute(migrator);
    expect(await ler()).toMatchObject({ queda: 50, jaJustificou: ["3"] });
  });
});

describe("B8: o texto cifrado é preso à linha", () => {
  it("copiado para outra linha, não abre", () => {
    const a = randomUUID();
    const c = cifrarTexto(org.id, "opportunity_messages.body", a, "segredo inventado");
    const abrir = (linha: string) =>
      decifrarTexto(org.id, "opportunity_messages.body", linha, c.valor, c.chave);
    expect(abrir(a)).toBe("segredo inventado");
    expect(() => abrir(randomUUID())).toThrow("não confere");
  });
});

describe("6 e 7: pedidos do titular", () => {
  it("tarefas e agenda entram com texto legível; anonimizado não tem o que atender", async () => {
    const nome = "Titular Inventada Quatro";
    const pessoa = await createSyntheticPerson(org, nome, ["titular4@exemplo.invalid"]);
    await sql`update people set preferred_channel = 'email', decision_role = 'decisor-tecnico'
      where id = ${pessoa}`.execute(migrator);
    await sql`insert into tasks (organization_id, title, person_id, due_at, status)
      values (${org.id}, 'Retornar ligação', ${pessoa}, '2030-03-01T15:00:00Z', 'em-andamento')`.execute(
      migrator,
    );
    await sql`insert into calendar_events
        (organization_id, owner_user_id, source, title, starts_at, ends_at, timezone)
      values (${org.id}, ${vendedor.id}, 'manual', ${`Visita com ${nome}`},
        '2030-03-02T15:00:00Z', '2030-03-02T16:00:00Z', 'America/Sao_Paulo')`.execute(migrator);
    const privacidade = new PrivacyService(db, {} as never);
    const atendimento = new AtendimentoTitularService(db);
    const pedir = (subjectType: "pessoa" | "usuario", subjectId: string) =>
      privacidade.createDataSubjectRequest(de(admin), { kind: "acesso", subjectType, subjectId });
    const pedido = await pedir("pessoa", pessoa);
    const { conteudo } = await atendimento.preparar(de(admin), pedido.id);
    for (const texto of [
      "Retornar ligação",
      `Visita com ${nome}`,
      "01/03/2030, 12:00",
      "Em andamento",
      "Decisor técnico",
      "E-mail",
    ])
      expect(conteudo).toContain(texto);
    expect(conteudo).not.toContain("decisor-tecnico");
    expect(conteudo).not.toContain("2030-03-01T");
    const meu = await atendimento.preparar(de(admin), (await pedir("usuario", vendedor.id)).id);
    expect(meu.conteudo).toContain("Sua agenda");
    expect(meu.conteudo).toContain(`Visita com ${nome}`);

    const linha = async () =>
      (await privacidade.listDataSubjectRequests(de(admin))).find((r) => r.id === pedido.id)!;
    expect((await linha()).subjectErased).toBe(false);
    await sql`update people set anonymized_at = now() where id = ${pessoa}`.execute(migrator);
    expect((await linha()).subjectErased).toBe(true);
  });
});
