import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { withTenant } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import type { Aviso, FonteId } from "../../src/modules/radar/fonte.js";
import { pareceRepetida } from "../../src/modules/radar/mesmo-certame.js";
import { ParesService } from "../../src/modules/radar/pares.service.js";
import type { Perfil } from "../../src/modules/radar/qualification.js";
import { RadarService } from "../../src/modules/radar/radar.service.js";
import { SupplierService } from "../../src/modules/radar/supplier.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** Mesma compra em dois sistemas com números de processo diferentes (P0F). Dados inventados. */
const db = getAppDb();
const orgs: SyntheticOrg[] = [];
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});
const presalesMudo = { notifyOpportunityChanged: async () => {} } as never;
const trilha = {
  registrarValorInicialNaTransacao: async () => {},
  registrarMudancaNaTransacao: async () => {},
  registrar: async () => {},
} as never;
const opps = new OpportunitiesService(db, trilha, presalesMudo);
const leads = new LeadsService(db, opps, {} as never);
const radar = new RadarService(db, leads);
const pares = new ParesService(db);

const pub = (extra: Partial<Aviso> = {}): Aviso => ({
  referencia: "11111111000111-1-000001/2027",
  orgao: "Secretaria de Obras do Estado",
  cnpj: "11111111000111",
  processo: "OBR-PRC-2027/00001",
  numero: "9",
  ano: 2027,
  objeto: "Fornecimento e pavimentação de ruas no bairro das Flores",
  uf: "PB",
  modalidade: 6,
  situacao: "divulgada",
  atualizadoEm: "2026-12-29T12:00:00.000Z",
  encerramento: "2030-01-19T12:00:00.000Z",
  abertura: null,
  sessao: null,
  fuso: "-03:00",
  orcamento: { situacao: "informado", valor: 7459644.64 },
  itens: [],
  arquivos: [],
  link: "https://exemplo.invalid/1",
  sistema: "Compras.gov.br",
  ...extra,
});
/** A segunda publicação: outro sistema, outro processo, outro número, texto resumido. */
const outra = (extra: Partial<Aviso> = {}) =>
  pub({
    referencia: "22222222000122-1-000002/2027",
    processo: "31.202.000999.2027",
    numero: "31202-043",
    objeto: "Pavimentação de ruas no bairro das Flores, fornecimento",
    sistema: "Central de Compras",
    ...extra,
  });

describe("semelhança entre publicações de sistemas diferentes", () => {
  it("mesma compra retida; compra claramente distinta não", () => {
    expect(pareceRepetida(pub(), outra())).toBe(true);
    // Objeto genérico de um lado, processo cortado, mesmo valor e data (Bahia).
    expect(
      pareceRepetida(
        pub({ processo: "00604132026005542816", objeto: "Aquisição de bens comuns", numero: "1" }),
        outra({ processo: "006.0413.2026.005542", objeto: "Serviço de copa e cozinha" }),
      ),
    ).toBe(true);
    // Áreas diferentes, sem valor.
    const concessao = (m: string) => ({
      objeto: `Concessão de espaço de ${m} m2 para lanchonete no prédio central`,
      orcamento: { situacao: "desconhecido" as const, valor: null },
    });
    expect(pareceRepetida(pub(concessao("19")), outra(concessao("7,09")))).toBe(false);
    // Valor quase igual, outro município, outra data.
    expect(
      pareceRepetida(
        pub({ objeto: "Perfuração de poço tubular no município de Alfa" }),
        outra({
          objeto: "Perfuração de poço tubular no município de Beta",
          orcamento: { situacao: "informado", valor: 7484000 },
          encerramento: "2030-01-29T12:00:00.000Z",
        }),
      ),
    ).toBe(false);
    expect(pareceRepetida(pub(), outra({ uf: "PE" }))).toBe(false);
  });
});

async function cenario() {
  const org = await createSyntheticOrg("p0f");
  orgs.push(org);
  const email = `dona-${randomUUID()}@p0f.test`;
  const dona = await createSyntheticUser(org, email, "org_admin");
  const ctx = { organizationId: org.id, actorUserId: dona.id };
  const profile: Perfil = {
    terms: ["fornecimento"],
    exclude: [],
    ufs: ["PB"],
    modalities: [6],
    minHours: 24,
    automatic: true,
    ownerId: dona.id,
  };
  await radar.save(ctx, profile, true, 0);
  const cfg = { profile: { ...profile, modalities: [0, 6] }, revision: 1 };
  const entrar = (source: FonteId, a: Aviso) =>
    // Um item com o termo do perfil faz o Radar criar o lead sozinho; difere entre publicações.
    withTenant(db, ctx, (t) =>
      radar.ingest(t, org.id, source, cfg, {
        ...a,
        itens: [{ numero: 1, descricao: `fornecimento ${a.processo}`, orcamento: a.orcamento }],
      }),
    );
  const contar = async (tabela: string, onde = sql`true`) =>
    Number(
      (
        await sql<{ n: string }>`select count(*) as n from ${sql.table(tabela)}
          where organization_id = ${org.id} and ${onde}`.execute(getMigratorDb())
      ).rows[0]!.n,
    );
  const unicoLead = async () =>
    (
      await sql<{ id: string }>`select id from leads where organization_id = ${org.id}`.execute(
        getMigratorDb(),
      )
    ).rows[0]!.id;
  return { org, ctx, email, entrar, contar, unicoLead };
}

describe("o segundo sistema nunca cria o segundo lead", () => {
  it("lead já nascido: avisa nele, marca repetida e a pessoa junta sem perder nada", async () => {
    const t = await cenario();
    expect((await t.entrar("pncp", pub()))?.lead).toBe("criado");
    expect((await t.entrar("pncp", outra()))?.lead).toBe("retido-por-duvida");
    expect(await t.contar("leads")).toBe(1);
    expect(await t.contar("notifications", sql`title = 'Pode ser repetida'`)).toBe(1);
    const id = await t.unicoLead();
    expect((await leads.bidOfLead(t.ctx, t.email, id)).bid?.repetida).toBe(true);
    const { pares: abertos } = await pares.list(t.ctx);
    await pares.decide(t.ctx, abertos[0]!.id, true);
    expect((await leads.bidOfLead(t.ctx, t.email, id)).bid?.repetida).toBe(false);
    expect(await t.contar("leads", sql`archived_at is null`)).toBe(1);
    expect((await t.entrar("pncp", outra()))?.lead).toBe("ja-existia");
  });

  it("um sistema diz 2026 e o outro 2027: ainda um lead, e a pessoa consegue juntar", async () => {
    const t = await cenario();
    await t.entrar("pncp", pub({ ano: 2026 }));
    expect((await t.entrar("pncp", outra()))?.lead).toBe("retido-por-duvida");
    const { pares: abertos } = await pares.list(t.ctx);
    await pares.decide(t.ctx, abertos[0]!.id, true);
    expect(await t.contar("leads")).toBe(1);
    // A recompra do ano seguinte, sem data em comum, não é retida.
    expect(
      pareceRepetida(pub({ ano: 2026 }), outra({ encerramento: "2031-01-19T12:00:00.000Z" })),
    ).toBe(false);
  });

  it("as duas publicações ao mesmo tempo: um lead", async () => {
    const t = await cenario();
    await Promise.all([t.entrar("pncp", pub()), t.entrar("pncp", outra())]);
    expect(await t.contar("leads")).toBe(1);
  });

  it("estadual com processo diferente do PNCP: um lead", async () => {
    const t = await cenario();
    await t.entrar("pncp", pub());
    const estado = outra({ referencia: "pb:999", sistema: null, versao: "v1", chaves: [] });
    expect((await t.entrar("pb", estado))?.lead).toBe("retido-por-duvida");
    expect(await t.contar("leads")).toBe(1);
  });
});

describe("vincular à oportunidade que já existe (R3-9C-A07)", () => {
  async function comLead() {
    const t = await cenario();
    await t.entrar("pncp", pub());
    const funil = await getMigratorDb()
      .insertInto("pipelines")
      .values({ organization_id: t.org.id, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .insertInto("stages")
      .values({
        organization_id: t.org.id,
        pipeline_id: funil.id,
        key: "qualificacao",
        name: "Qualificação",
        stage_order: 1,
        type: "aberta",
      })
      .execute();
    const empresa = (
      await getMigratorDb()
        .insertInto("companies")
        .values({ organization_id: t.org.id, name: "Órgão" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const nova = async (name: string) =>
      (await opps.create(t.ctx, t.email, { name, companyId: empresa, value: 1 })).id as string;
    return { ...t, id: await t.unicoLead(), nova };
  }

  it("dois cliques: um vínculo e nenhum erro", async () => {
    const t = await comLead();
    const opp = await t.nova("A");
    const vincular = () => leads.linkOpportunity(t.ctx, t.email, t.id, opp);
    const r = await Promise.all([vincular(), vincular()]);
    expect(r.map((x) => x.convertedOpportunityId)).toEqual([opp, opp]);
  });

  it("duas pessoas, duas oportunidades: só um vínculo vale", async () => {
    const t = await comLead();
    const [a, b] = [await t.nova("A"), await t.nova("B")];
    const r = await Promise.allSettled(
      [a, b].map((o) => leads.linkOpportunity(t.ctx, t.email, t.id, o)),
    );
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});

describe("suspensão cala os lembretes; só quem suspendeu reabre (R3-9C-A05)", () => {
  const estados = async (org: string) =>
    (
      await sql<{ state: string; due: string }>`select state,
          to_char(due_at at time zone 'UTC', 'YYYY-MM-DD') as due from bid_reminders
        where organization_id = ${org} and kind = 'proposta'`.execute(getMigratorDb())
    ).rows[0]!;
  // Mesma chave exata: o portal do estado entra no certame do PNCP.
  const doPncp = (extra: Partial<Aviso> = {}) => pub({ chaves: ["pb:ctrl:x"], ...extra });
  const doEstado = (extra: Partial<Aviso> = {}) =>
    pub({ referencia: "pb:1", chaves: ["pb:ctrl:x"], sistema: null, versao: "v", ...extra });
  const depois = (n: number) => ({ atualizadoEm: `2026-12-3${n}T00:00:00.000Z` });

  it("PNCP suspende: arquivo estadual atrasado não religa; reabertura traz o prazo novo", async () => {
    const t = await cenario();
    await t.entrar("pncp", doPncp());
    await t.entrar("pncp", doPncp({ situacao: "suspensa", ...depois(0) }));
    await t.entrar("pb", doEstado());
    expect(await estados(t.org.id)).toMatchObject({ state: "suspenso" });
    await t.entrar("pncp", doPncp({ encerramento: "2030-02-20T12:00:00.000Z", ...depois(1) }));
    expect(await estados(t.org.id)).toEqual({ state: "ativo", due: "2030-02-20" });
  });

  it("portal do estado suspende: o PNCP sem a notícia não religa", async () => {
    const t = await cenario();
    await t.entrar("pncp", doPncp());
    await t.entrar("pb", doEstado({ situacao: "suspensa" }));
    await t.entrar("pncp", doPncp({ objeto: pub().objeto + " retificado", ...depois(0) }));
    expect(await estados(t.org.id)).toMatchObject({ state: "suspenso" });
  });

  it("evento do portal aprovado suspende e, com prazo novo, reabre", async () => {
    const t = await cenario();
    await t.entrar("pncp", doPncp());
    const fornecedores = new SupplierService(db, leads);
    const bid = (
      await sql<{ bid_id: string; lead_id: string }>`select bid_id, lead_id from bid_leads
        where organization_id = ${t.org.id}`.execute(getMigratorDb())
    ).rows[0]!;
    const aprovar = async (kind: string, deadline: string) => {
      const p = { kind, deadline, process: "OBR", lot: "1", title: "Aviso do portal" };
      const { id } = await getMigratorDb()
        .insertInto("supplier_events")
        .values({
          organization_id: t.org.id,
          dedupe: randomUUID(),
          fingerprint: randomUUID(),
          proposal: JSON.stringify({ ...p, cnpj: "11111111000111", agency: "Órgão" }),
          bid_id: bid.bid_id,
          message_hash: randomUUID(),
          owner_id: t.ctx.actorUserId,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await fornecedores.decide(t.ctx, id, true);
    };
    await aprovar("suspensao", "2030-01-19T12:00:00.000Z");
    expect(await estados(t.org.id)).toMatchObject({ state: "suspenso" });
    await aprovar("prazo", "2030-03-05T12:00:00.000Z");
    expect(await estados(t.org.id)).toEqual({ state: "ativo", due: "2030-03-05" });
  });
});
