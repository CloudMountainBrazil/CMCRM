import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterAll, describe, expect, it, vi } from "vitest";
import { resolveDocumentRowCondition, withTenant } from "db";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
import { enviarLembretes } from "../../src/modules/radar/lembretes.js";
import { NoticeFiles } from "../../src/modules/radar/notice-files.js";
import { ParesService } from "../../src/modules/radar/pares.service.js";
import { FontePncp } from "../../src/modules/radar/pncp.js";
import type { Perfil } from "../../src/modules/radar/qualification.js";
import { RadarTelaService } from "../../src/modules/radar/radar-tela.service.js";
import { RadarJob } from "../../src/modules/radar/radar.job.js";
import { RadarService } from "../../src/modules/radar/radar.service.js";
import {
  closeTestDbConnections,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** Tela de licitações (L9). Só o portal do PNCP é substituído; o resto é de verdade. Sem IA. */
type Json = Record<string, unknown>;
const real = <T = Json>(nome: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/pncp/${nome}.json`, import.meta.url), "utf8")) as T;

interface Edital {
  detalhe: Json;
  itens: Json[];
  arquivos: Json[];
}
const edital = (nome: "saeb" | "bb", muda: Json = {}): Edital => ({
  // Prazo empurrado para o futuro do relógio do teste; o resto é o que o portal devolveu.
  detalhe: {
    ...real(`ba-${nome}-detalhe`),
    dataEncerramentoProposta: "2030-01-19T09:00:00",
    ...muda,
  },
  itens: real<Json[]>(`ba-${nome}-itens`),
  arquivos: real<Json[]>(`ba-${nome}-arquivos`),
});

/** Portal falso: serve os editais que o teste puser, no formato e nos caminhos do PNCP. */
class Portal {
  editais: Edital[] = [];
  pedidos: string[] = [];
  falhar: ((path: string) => Response | null) | null = null;
  readonly fonte = new FontePncp({
    pausaMs: 0,
    buscar: async (url) => this.responder(String(url)),
  });

  private responder(endereco: string): Response {
    const url = new URL(endereco);
    this.pedidos.push(url.pathname);
    const falha = this.falhar?.(url.pathname);
    if (falha) return falha;
    if (url.pathname.endsWith("/atualizacao")) {
      const pagina = Number(url.searchParams.get("pagina"));
      return Response.json({
        data: this.editais.slice((pagina - 1) * 50, pagina * 50).map((e) => e.detalhe),
        numeroPagina: pagina,
        paginasRestantes: Math.max(0, Math.ceil(this.editais.length / 50) - pagina),
      });
    }
    const [, cnpj, ano, seq, resto = ""] = /orgaos\/(\w+)\/compras\/(\d+)\/(\d+)(\/.*)?$/.exec(
      url.pathname,
    )!;
    const e = this.editais.find(
      (x) =>
        (x.detalhe.orgaoEntidade as Json).cnpj === cnpj &&
        x.detalhe.anoCompra === Number(ano) &&
        x.detalhe.sequencialCompra === Number(seq),
    )!;
    if (resto === "/itens/quantidade") return Response.json(e.itens.length);
    if (resto === "/arquivos") return Response.json(e.arquivos);
    if (resto === "/itens") {
      const p = Number(url.searchParams.get("pagina"));
      const t = Number(url.searchParams.get("tamanhoPagina"));
      return Response.json(e.itens.slice((p - 1) * t, p * t));
    }
    return Response.json(e.detalhe);
  }
}

const db = getAppDb();
const orgs: SyntheticOrg[] = [];
const raiz = mkdtempSync(join(tmpdir(), "cmcrm-l9-"));
process.env.FILESYSTEM_STORAGE_ROOT = raiz;
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
  rmSync(raiz, { recursive: true, force: true });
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
const tela = new RadarTelaService(db, leads, new ValueTrailService(db));
const pares = new ParesService(db);

const perfil = (dono: SyntheticUser, extra: Partial<Perfil> = {}): Perfil => ({
  terms: ["aquisição de bens comuns", "medicamentos", "solução injetável"],
  exclude: [],
  ufs: ["BA"],
  modalities: [6],
  minHours: 24,
  automatic: true,
  ownerId: dono.id,
  ...extra,
});

async function cenario(extra: Partial<Perfil> = {}) {
  const org = await createSyntheticOrg("l9");
  orgs.push(org);
  const dona = await createSyntheticUser(org, `dona-${randomUUID()}@l9.test`, "org_admin");
  const executivo = await getMigratorDb()
    .insertInto("permission_profiles")
    .values({
      organization_id: org.id,
      slug: "executivo-comercial",
      name: "Executivo",
      job_role: null,
      capabilities: JSON.stringify(["business.write"]),
      is_system: false,
      data_scope: "own",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const vendedor = async () => {
    const u = await createSyntheticUser(org, `v-${randomUUID()}@l9.test`, "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: executivo.id })
      .where("id", "=", u.id)
      .execute();
    return u;
  };
  const de = (u: SyntheticUser) => ({ organizationId: org.id, actorUserId: u.id });
  const ctx = de(dona);
  const portal = new Portal();
  await radar.save(ctx, perfil(dona, extra), true, 0);
  const passar = async () => {
    await sql`update radar_tracks set next_run = now() where organization_id = ${org.id}`.execute(
      getMigratorDb(),
    );
    await sql`update radar_pending set next_run = now() where organization_id = ${org.id}`.execute(
      getMigratorDb(),
    );
    return new RadarJob(db, radar, [portal.fonte]).run(org.id);
  };
  const contar = async (tabela: string, onde = sql`true`) =>
    Number(
      (
        await sql<{
          n: string;
        }>`select count(*) as n from ${sql.table(tabela)} where organization_id = ${org.id} and ${onde}`.execute(
          getMigratorDb(),
        )
      ).rows[0]!.n,
    );
  const leadsAtivos = () => contar("leads", sql`archived_at is null`);
  const item = async (u: SyntheticUser = dona) => (await tela.list(de(u), "todas", "", 0)).itens;
  const empresa = async () =>
    (
      await getMigratorDb()
        .insertInto("companies")
        .values({ organization_id: org.id, name: `Cliente ${randomUUID()}` })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  const manual = (
    u: SyntheticUser,
    bid: { processo?: string; numero?: string; orgao?: string; cnpj?: string },
    distinctFrom?: string[],
  ) => {
    const d = edital("saeb").detalhe;
    return leads.create(
      de(u),
      {
        origin: "manual",
        channelHandle: "telefone",
        ownerUserId: u.id,
        bid: {
          orgao: "Secretaria digitada",
          cnpj: "05.816.630/0001-52",
          processo: String(d.processo),
          numero: String(d.numeroCompra),
          ano: 2026,
          ...bid,
        },
        distinctFrom,
      },
      u.email,
    );
  };
  return {
    org,
    dona,
    vendedor,
    de,
    ctx,
    portal,
    passar,
    contar,
    leadsAtivos,
    item,
    empresa,
    manual,
  };
}

const recusa = (code: string) =>
  expect.objectContaining({ response: expect.objectContaining({ code }) });

describe("sem lead duplicado", () => {
  type Cenario = Awaited<ReturnType<typeof cenario>>;
  /** Evento de fornecedor aprovado direto numa oportunidade, no certame pedido (rev5, M2). */
  const registrarDireto = async (t: Cenario, bidId: string) => {
    const opp = await createSyntheticOpportunity(
      t.org,
      await t.empresa(),
      await createSyntheticPipelineStage(t.org),
      "Negócio direto",
    );
    await sql`insert into supplier_events
        (organization_id, bid_id, dedupe, fingerprint, proposal, state, decided_at, opportunity_id)
      values (${t.org.id}, ${bidId}, ${randomUUID()}, 'f', '{"kind":"documentos","lot":"1"}', 'approved',
        now(), ${opp})`.execute(getMigratorDb());
  };
  const certame = async () =>
    (
      await sql<{ id: string }>`select id from bids order by created_at desc limit 1`.execute(
        getMigratorDb(),
      )
    ).rows[0]!.id;

  it("já registrada numa oportunidade: o Radar não abre lead e o aceite é recusado", async () => {
    const t = await cenario({ automatic: false });
    t.portal.editais = [edital("saeb")];
    await t.passar();
    await registrarDireto(t, await certame());
    const [e] = await t.item();
    await expect(tela.decide(t.ctx, e!.id, e!.sequence, true)).rejects.toEqual(
      recusa("BID_HAS_OPPORTUNITY"),
    );
    expect(await t.contar("leads")).toBe(0);
    await radar.save(t.ctx, perfil(t.dona), true, 1);
    t.portal.editais = [edital("saeb", { dataAtualizacao: "2030-01-01T00:00:00" })];
    expect(await t.passar()).toEqual([{ certameNovo: false, lead: "ja-existia" }]);
    expect(await t.contar("leads")).toBe(0);
  });

  it("lead à mão primeiro, Radar depois: um lead", async () => {
    const t = await cenario();
    await t.manual(t.dona, {});
    t.portal.editais = [edital("saeb")];
    expect(await t.passar()).toEqual([{ certameNovo: false, lead: "ja-existia" }]);
    expect(await t.leadsAtivos()).toBe(1);
  });

  it("Radar primeiro, lead à mão depois: recusa e diz que já existe; nada fica", async () => {
    const t = await cenario();
    t.portal.editais = [edital("saeb")];
    await t.passar();
    await expect(t.manual(t.dona, {})).rejects.toEqual(recusa("BID_HAS_LEAD"));
    expect(await t.contar("leads")).toBe(1);
  });

  it("número escrito de outro modo casa; semelhança parcial pergunta, e só cria se a pessoa disser que é outra", async () => {
    const t = await cenario();
    const d = edital("saeb").detalhe;
    await t.manual(t.dona, {});
    await expect(
      t.manual(t.dona, {
        processo: ` ${String(d.processo)} `,
        numero: `000${String(d.numeroCompra)}`,
      }),
    ).rejects.toEqual(recusa("BID_HAS_LEAD"));
    const erro = await t
      .manual(t.dona, { numero: "999999" })
      .catch(
        (e: unknown) =>
          (e as { response: { code: string; candidates: { bidId: string }[] } }).response,
      );
    expect(erro).toMatchObject({ code: "BID_SIMILAR" });
    expect(await t.contar("leads")).toBe(1);
    await t.manual(
      t.dona,
      { numero: "999999" },
      (erro as { candidates: { bidId: string }[] }).candidates.map((c) => c.bidId),
    );
    expect(await t.contar("leads")).toBe(2);
    expect(
      await t.contar("bid_doubts", sql`state = 'diferente' and decided_by = ${t.dona.id}`),
    ).toBe(1);
  });

  it("dois cadastros ao mesmo tempo: um lead", async () => {
    const t = await cenario();
    const r = await Promise.allSettled([t.manual(t.dona, {}), t.manual(t.dona, {})]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await t.contar("leads")).toBe(1);
  });

  it("dois cliques em aceitar: um lead de origem licitação, com fonte e data do dado", async () => {
    const t = await cenario({ automatic: false });
    t.portal.editais = [edital("saeb")];
    await t.passar();
    const [e] = await t.item();
    expect(e).toMatchObject({
      grupo: "revisao",
      leadId: null,
      fontes: [expect.objectContaining({ fonte: "pncp", dadosDe: expect.any(String) })],
    });
    const [a, b] = await Promise.all([
      tela.decide(t.ctx, e!.id, e!.sequence, true),
      tela.decide(t.ctx, e!.id, e!.sequence, true),
    ]);
    expect(a.leadId).toBe(b.leadId);
    expect(await t.contar("leads", sql`origin = 'licitacao'`)).toBe(1);
  });
});

describe("pares parecidos", () => {
  async function doisPublicados(extra: Partial<Perfil> = {}) {
    const t = await cenario(extra);
    t.portal.editais = [edital("saeb")];
    await t.passar();
    t.portal.editais = [edital("saeb"), edital("bb")];
    await t.passar();
    const { pares: lista } = await pares.list(t.ctx);
    expect(lista).toHaveLength(1);
    return { ...t, par: lista[0]! };
  }

  it("mostra os dois lados com o que coincide e o que difere; juntar vale na releitura; desfazer volta", async () => {
    const t = await doisPublicados();
    expect(t.par.campos.map((c) => c.resultado)).toEqual(
      expect.arrayContaining(["igual", "diferente"]),
    );
    await pares.decide(t.ctx, t.par.id, true);
    expect(await t.item()).toHaveLength(1);
    expect((await t.item())[0]!.fontes).toHaveLength(2);
    await t.passar();
    expect(await t.leadsAtivos()).toBe(1);
    const [feito] = (await pares.list(t.ctx)).decididos;
    expect(feito).toMatchObject({ tipo: "juntadas" });
    await pares.undo(t.ctx, feito!.id);
    expect((await pares.list(t.ctx)).pares).toHaveLength(1);
    expect(await t.item()).toHaveLength(2);
    expect(await t.contar("bids", sql`merged_into is not null`)).toBe(0);
    expect(await t.contar("audit_log", sql`entity_table = 'bid_merges'`)).toBe(2);
  });

  it("manter separados libera o segundo lead; desfazer reabre o par", async () => {
    const t = await doisPublicados();
    await pares.decide(t.ctx, t.par.id, false);
    const retido = (await t.item()).find((i) => !i.leadId)!;
    await tela.decide(t.ctx, retido.id, retido.sequence, true);
    expect(await t.leadsAtivos()).toBe(2);
    const feito = (await pares.list(t.ctx)).decididos.find((d) => d.tipo === "separadas")!;
    await pares.undo(t.ctx, feito.id);
    expect((await pares.list(t.ctx)).pares).toHaveLength(1);
  });

  it("juntar dois que têm lead arquiva um, leva os anexos, e desfazer devolve", async () => {
    const t = await doisPublicados();
    await pares.decide(t.ctx, t.par.id, false);
    const retido = (await t.item()).find((i) => !i.leadId)!;
    await tela.decide(t.ctx, retido.id, retido.sequence, true);
    const reaberta = (await pares.list(t.ctx)).decididos.find((d) => d.tipo === "separadas")!;
    await pares.undo(t.ctx, reaberta.id);
    await pares.decide(t.ctx, (await pares.list(t.ctx)).pares[0]!.id, true);
    expect([await t.leadsAtivos(), await t.contar("leads")]).toEqual([1, 2]);
    await pares.undo(t.ctx, (await pares.list(t.ctx)).decididos[0]!.id);
    expect(await t.leadsAtivos()).toBe(2);
  });
});

describe("carteira atual", () => {
  it("só quem cuida hoje vê, decide e é avisado; transferido o lead, muda junto", async () => {
    const t = await cenario();
    const a = await t.vendedor();
    const b = await t.vendedor();
    await radar.save(t.ctx, perfil(a), true, 1);
    t.portal.editais = [edital("saeb")];
    await t.passar();
    const [e] = await t.item(a);
    expect(e?.leadId).toBeTruthy();
    expect(await t.item(b)).toEqual([]);
    await expect(tela.detail(t.de(b), e!.id)).rejects.toThrow("não encontrada");
    await expect(tela.decide(t.de(b), e!.id, 1, false)).rejects.toThrow("não encontrada");
    await leads.update(t.ctx, t.dona.email, e!.leadId!, { ownerUserId: b.id });
    expect(await t.item(a)).toEqual([]);
    expect(await t.item(b)).toHaveLength(1);
    t.portal.editais = [
      edital("saeb", {
        dataAtualizacaoGlobal: "2030-01-01T10:00:00",
        dataEncerramentoProposta: "2030-02-01T09:00:00",
      }),
    ];
    await t.passar();
    expect(
      await t.contar(
        "notifications",
        sql`user_id = ${b.id} and kind = 'licitacao' and body like '%Prazo de proposta%'`,
      ),
    ).toBe(1);
    expect(
      await t.contar(
        "notifications",
        sql`user_id = ${a.id} and title = 'Atualização de licitação'`,
      ),
    ).toBe(0);
  });
});

describe("lembretes pelas datas do edital", () => {
  it("retificação, suspensão e reabertura mudam o lembrete; data à mão fica; envia uma vez; ciência", async () => {
    const t = await cenario();
    const versao = async (muda: Record<string, unknown>) => {
      t.portal.editais = [edital("saeb", muda)];
      await t.passar();
    };
    const lembrete = async () =>
      (
        await sql<{
          due: Date;
          state: string;
        }>`select due_at as due, state from bid_reminders where organization_id = ${t.org.id} and kind = 'proposta'`.execute(
          getMigratorDb(),
        )
      ).rows[0]!;
    await versao({});
    const primeiro = (await lembrete()).due.getTime();
    await versao({
      dataAtualizacaoGlobal: "2030-01-01T10:00:00",
      dataEncerramentoProposta: "2030-01-25T09:00:00",
    });
    expect((await lembrete()).due.getTime()).toBeGreaterThan(primeiro);
    let [e] = await t.item();
    expect(e!.mudou).toBe(true);
    expect((await tela.detail(t.ctx, e!.id)).mudancas.join()).toContain("Prazo de proposta");
    await tela.acknowledge(t.ctx, e!.id, e!.sequence);
    expect((await t.item())[0]!.mudou).toBe(false);
    await versao({
      dataAtualizacaoGlobal: "2030-01-02T10:00:00",
      dataEncerramentoProposta: "2030-01-25T09:00:00",
      situacaoCompraId: 4,
    });
    expect((await lembrete()).state).toBe("suspenso");
    await versao({
      dataAtualizacaoGlobal: "2030-01-03T10:00:00",
      dataEncerramentoProposta: "2030-01-25T09:00:00",
      situacaoCompraId: 1,
    });
    expect((await lembrete()).state).toBe("ativo");
    [e] = await t.item();
    await tela.setDate(t.ctx, e!.id, e!.sequence, "proposta", "2030-01-10T12:00:00Z");
    await versao({
      dataAtualizacaoGlobal: "2030-01-04T10:00:00",
      dataEncerramentoProposta: "2030-01-28T09:00:00",
    });
    expect((await lembrete()).due.toISOString()).toBe("2030-01-10T12:00:00.000Z");
    const em = new Date("2030-01-08T12:00:00Z");
    expect(
      await withTenant(db, t.ctx, (trx) => enviarLembretes(trx, t.org.id, em)),
    ).toBeGreaterThanOrEqual(1);
    const antes = await t.contar("notifications", sql`source_table = 'bid_reminders'`);
    await withTenant(db, t.ctx, (trx) => enviarLembretes(trx, t.org.id, em));
    expect(await t.contar("notifications", sql`source_table = 'bid_reminders'`)).toBe(antes);
  });
});

describe("lotes, conversão e vínculo", () => {
  async function comLead() {
    const t = await cenario();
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
    t.portal.editais = [edital("saeb")];
    await t.passar();
    const [e] = await t.item();
    const d = await tela.detail(t.ctx, e!.id);
    expect(d.itens.length).toBeGreaterThanOrEqual(3);
    return { ...t, e: e!, numeros: d.itens.map((i) => i.numero) };
  }
  const previsao = async (org: string) =>
    Number(
      (
        await sql<{
          s: string;
        }>`select coalesce(sum(value),0) as s from opportunities where organization_id = ${org} and deleted_at is null`.execute(
          getMigratorDb(),
        )
      ).rows[0]!.s,
    );

  it("só o gestor separa, com justificativa; conversão soma por lote, num commit, sem contar duas vezes", async () => {
    const t = await comLead();
    const [n1, n2, n3] = t.numeros as [number, number, number];
    const v = await t.vendedor();
    const pedido = {
      sequence: t.e.sequence,
      item: n1,
      reason: "outro time atende este lote",
      ownerId: v.id,
    };
    await expect(tela.separate(t.de(v), t.e.id, pedido)).rejects.toThrow("gestor");
    const sep = await tela.separate(t.ctx, t.e.id, pedido);
    await expect(tela.separate(t.ctx, t.e.id, pedido)).rejects.toEqual(recusa("BID_LOT_SEPARATED"));
    const company = await t.empresa();
    const converter = (lead: string, lots: { item: number; value: number }[]) =>
      leads.convert(t.ctx, t.dona.email, lead, {
        companyId: company,
        opportunityName: "Certame",
        value: 999999,
        lots,
      });
    await expect(converter(t.e.leadId!, [{ item: n1, value: 100 }])).rejects.toThrow("outro lead");
    const dois = await Promise.allSettled([
      converter(t.e.leadId!, [
        { item: n2, value: 200 },
        { item: n3, value: 300 },
      ]),
      converter(t.e.leadId!, [{ item: n2, value: 200 }]),
    ]);
    expect(dois.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await t.contar("opportunities")).toBe(1);
    await converter(sep.leadId, [{ item: n1, value: 100 }]);
    const total = await previsao(t.org.id);
    expect([300, 600]).toContain(total);
    expect(
      Number(
        (
          await sql<{
            s: string;
          }>`select sum(value) as s from bid_lot_values where organization_id = ${t.org.id}`.execute(
            getMigratorDb(),
          )
        ).rows[0]!.s,
      ),
    ).toBe(total);
  });

  it("separar depois de convertido tira o lote da oportunidade de origem", async () => {
    const t = await comLead();
    const [n1, n2] = t.numeros as [number, number];
    await leads.convert(t.ctx, t.dona.email, t.e.leadId!, {
      companyId: await t.empresa(),
      opportunityName: "Certame",
      lots: [
        { item: n1, value: 80 },
        { item: n2, value: 100 },
      ],
    });
    await tela.separate(t.ctx, t.e.id, {
      sequence: t.e.sequence,
      item: n2,
      reason: "parceiro diferente",
      ownerId: t.dona.id,
    });
    expect(await previsao(t.org.id)).toBe(80);
    expect(await t.contar("opportunity_value_trail")).toBeGreaterThan(0);
  });

  /** Proposta liberada como o CMPCP a deixa no banco (o CMPCP não diz quais lotes ela cobre). */
  async function liberar(t: Awaited<ReturnType<typeof comLead>>, opp: string, total: number) {
    const m = getMigratorDb();
    const n = (await t.contar("proposals")) + 1;
    const demanda = await sql<{ id: string }>`insert into presales_demands
        (organization_id, opportunity_id, company_id, demand_ref, sequence, idempotency_key,
         sent_by_user_id, sent_at, envelope, sheet)
      select organization_id, id, company_id, ${randomUUID()}, ${n}, ${randomUUID()}, ${t.dona.id},
             now(), '{}', '{}' from opportunities where id = ${opp} returning id`.execute(m);
    const p = await sql<{ id: string }>`insert into proposals
        (organization_id, opportunity_id, version, status, currency, total_value, origin)
      values (${t.org.id}, ${opp}, ${n}, 'enviada', 'BRL', ${total}, 'presales') returning id`.execute(
      m,
    );
    await sql`insert into presales_proposal_provenance
        (organization_id, proposal_id, demand_id, presales_proposal_id, presales_version,
         presales_status)
      values (${t.org.id}, ${p.rows[0]!.id}, ${demanda.rows[0]!.id}, 'prop', ${n}, 'sent')`.execute(
      m,
    );
    await sql`update opportunities set value = ${total} where id = ${opp}`.execute(m);
    return p.rows[0]!.id;
  }

  it("com proposta liberada, o lote só sai depois de proposta nova sem ele: meta sem dobro", async () => {
    const t = await comLead();
    const [n1, n2] = t.numeros as [number, number];
    const company = await t.empresa();
    const converter = (lead: string, lots: { item: number; value: number }[]) =>
      leads.convert(t.ctx, t.dona.email, lead, {
        companyId: company,
        opportunityName: "Certame",
        lots,
      });
    await converter(t.e.leadId!, [
      { item: n1, value: 100 },
      { item: n2, value: 50 },
    ]);
    const opp = (await tela.detail(t.ctx, t.e.id)).oportunidadeId!;
    const v1 = await liberar(t, opp, 150);
    const pedido = {
      sequence: t.e.sequence,
      item: n2,
      reason: "outro time atende este lote",
      ownerId: t.dona.id,
    };
    expect((await tela.detail(t.ctx, t.e.id)).propostaLiberada).toMatchObject({
      id: v1,
      menorQueAnterior: false,
    });
    for (const extra of [{}, { proposalWithoutLot: v1 }, { originValue: 100 }])
      await expect(tela.separate(t.ctx, t.e.id, { ...pedido, ...extra })).rejects.toEqual(
        recusa("BID_LOT_IN_PROPOSAL"),
      );
    expect(await t.contar("bid_leads")).toBe(1);

    const v2 = await liberar(t, opp, 100);
    for (const extra of [{}, { proposalWithoutLot: v1 }])
      await expect(tela.separate(t.ctx, t.e.id, { ...pedido, ...extra })).rejects.toEqual(
        recusa("BID_LOT_CONFIRM"),
      );
    const sep = await tela.separate(t.ctx, t.e.id, { ...pedido, proposalWithoutLot: v2 });
    await converter(sep.leadId, [{ item: n2, value: 50 }]);
    expect(await previsao(t.org.id)).toBe(150);
  });

  it("vincular a oportunidade que já existe não cria outra e leva o anexo", async () => {
    const t = await comLead();
    const company = await t.empresa();
    const opp = await opps.create(t.ctx, t.dona.email, {
      name: "Negócio existente",
      companyId: company,
      value: 10,
    });
    const antes = await t.contar("opportunities");
    const r = await leads.linkOpportunity(t.ctx, t.dona.email, t.e.leadId!, opp.id as string);
    expect(r).toMatchObject({ status: "convertido", convertedOpportunityId: opp.id });
    expect(await t.contar("opportunities")).toBe(antes);
  });

  it("PDF do edital: copia uma vez para o lead e segue a carteira dele", async () => {
    const t = await comLead();
    const a = await t.vendedor();
    const d = await tela.detail(t.ctx, t.e.id);
    const temporal = { startProcessing: async () => {} } as never;
    const docs = new DocumentsService(db, {} as never, opps, temporal, leads);
    const files = new NoticeFiles(db, docs);
    const buscar = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("%PDF-1.4 edital"));
    const pedido = { sequence: t.e.sequence, number: d.arquivos[0]!.numero };
    const um = await files.copy(t.ctx, t.e.id, pedido);
    expect((await files.copy(t.ctx, t.e.id, pedido)).id).toBe(um.id);
    expect(buscar).toHaveBeenCalledTimes(1);
    expect(String(buscar.mock.calls[0]![0])).toMatch(/^https:\/\/pncp\.gov\.br\/pncp-api\//);
    buscar.mockRestore();
    await expect(files.copy(t.de(a), t.e.id, pedido)).rejects.toThrow();
    const ve = () =>
      withTenant(db, t.ctx, async (trx) =>
        trx
          .selectFrom("documents")
          .select("id")
          .where("id", "=", um.id)
          .where(
            await resolveDocumentRowCondition(trx, {
              userId: a.id,
              role: "member",
              profileSlug: "executivo-comercial",
              dataScope: "own",
            }),
          )
          .execute(),
      );
    expect(await ve()).toHaveLength(0);
    await leads.update(t.ctx, t.dona.email, t.e.leadId!, { ownerUserId: a.id });
    expect(await ve()).toHaveLength(1);
  });
});

describe("R3-9C-A05: sessão, prazo de proposta e previsão são datas distintas", () => {
  async function convertida() {
    const t = await cenario();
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
    t.portal.editais = [edital("saeb")];
    await t.passar();
    const [e] = await t.item();
    await leads.convert(t.ctx, t.dona.email, e!.leadId!, {
      companyId: await t.empresa(),
      opportunityName: "Certame",
      value: 100,
    });
    const atual = async () => (await t.item())[0]!;
    const sessao = async (data: string | null) => {
      const x = await atual();
      await tela.setDate(t.ctx, x.id, x.sequence, "sessao", data);
    };
    const previsao = async () => (await tela.detail(t.ctx, (await atual()).id)).previsao;
    const digitar = (data: string) =>
      sql`update opportunities set expected_close_date = ${data} where organization_id = ${t.org.id}`.execute(
        getMigratorDb(),
      );
    return { ...t, sessao, previsao, digitar, atual };
  }

  it("sem sessão fica a confirmar; com sessão segue antecipação e adiamento", async () => {
    const t = await convertida();
    expect(await t.previsao()).toEqual({ data: null, manual: false });
    // Meia-noite e meia em UTC ainda é o dia anterior em Brasília.
    await t.sessao("2030-02-11T00:30:00Z");
    expect(await t.previsao()).toEqual({ data: "2030-02-10", manual: false });
    await t.sessao("2030-02-05T15:00:00Z");
    expect(await t.previsao()).toEqual({ data: "2030-02-05", manual: false });
    await t.sessao("2030-03-01T15:00:00Z");
    expect(await t.previsao()).toEqual({ data: "2030-03-01", manual: false });
    const d = await tela.detail(t.ctx, (await t.atual()).id);
    expect(d.lembretes.find((l) => l.kind === "sessao")).toMatchObject({ manual: true });
    expect(d.lembretes.find((l) => l.kind === "proposta")).toMatchObject({ manual: false });
    // A fonte não informa sessão: voltar a ela deixa a previsão a confirmar.
    await t.sessao(null);
    expect(await t.previsao()).toEqual({ data: null, manual: false });
  });

  it("a data digitada pelo BDM nunca se perde, nem com retificação, suspensão e reabertura", async () => {
    const t = await convertida();
    await t.sessao("2030-02-10T15:00:00Z");
    await t.digitar("2030-04-30");
    await t.sessao("2030-02-20T15:00:00Z");
    expect(await t.previsao()).toEqual({ data: "2030-04-30", manual: true });
    for (const [n, muda] of [
      { dataEncerramentoProposta: "2030-01-25T09:00:00" },
      { situacaoCompraId: 4 },
      { situacaoCompraId: 1 },
    ].entries()) {
      t.portal.editais = [
        edital("saeb", { dataAtualizacaoGlobal: `2030-01-0${n + 1}T10:00:00`, ...muda }),
      ];
      await t.passar();
      expect(await t.previsao()).toEqual({ data: "2030-04-30", manual: true });
    }
    // Voltar ao valor que um dia foi automático não devolve a data à fonte.
    await t.digitar("2030-02-10");
    await t.sessao("2030-05-01T15:00:00Z");
    expect(await t.previsao()).toEqual({ data: "2030-02-10", manual: true });
  });

  it("conversão com sessão já confirmada nasce com a previsão; data informada na conversão fica", async () => {
    const t = await cenario();
    await getMigratorDb()
      .insertInto("pipelines")
      .values({ organization_id: t.org.id, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow()
      .then((funil) =>
        getMigratorDb()
          .insertInto("stages")
          .values({
            organization_id: t.org.id,
            pipeline_id: funil.id,
            key: "qualificacao",
            name: "Qualificação",
            stage_order: 1,
            type: "aberta",
          })
          .execute(),
      );
    t.portal.editais = [edital("saeb")];
    await t.passar();
    const [e] = await t.item();
    await tela.setDate(t.ctx, e!.id, e!.sequence, "sessao", "2030-02-10T15:00:00Z");
    await leads.convert(t.ctx, t.dona.email, e!.leadId!, {
      companyId: await t.empresa(),
      opportunityName: "Certame",
      value: 100,
    });
    expect((await tela.detail(t.ctx, e!.id)).previsao).toEqual({
      data: "2030-02-10",
      manual: false,
    });
  });
});
