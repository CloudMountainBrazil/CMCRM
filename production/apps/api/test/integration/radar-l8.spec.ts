import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { registrarCertame, withTenant } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { FontePncp } from "../../src/modules/radar/pncp.js";
import type { Perfil } from "../../src/modules/radar/qualification.js";
import { RadarJob } from "../../src/modules/radar/radar.job.js";
import { RadarService } from "../../src/modules/radar/radar.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Coleta do PNCP sobre respostas REAIS (BA, pregão publicado duas vezes, 30/12/2026). Só o portal
 * é substituído; banco, certame, lead e avisos são os de verdade. O radar não usa IA.
 */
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
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});

const service = new RadarService(db, new LeadsService(db, {} as never, {} as never));

/** Termos que de fato aparecem nos itens do pregão real (medicamento). */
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
  const org = await createSyntheticOrg("l8");
  orgs.push(org);
  const dona = await createSyntheticUser(org, `dona-${randomUUID()}@l8.test`, "org_admin");
  const portal = new Portal();
  const job = () => new RadarJob(db, service, [portal.fonte]);
  const ctx = { organizationId: org.id, actorUserId: dona.id };
  await service.save(ctx, perfil(dona, extra), true, 0);
  const vencer = async () => {
    await sql`update radar_tracks set next_run = now() where organization_id = ${org.id}`.execute(
      getMigratorDb(),
    );
    await sql`update radar_pending set next_run = now() where organization_id = ${org.id}`.execute(
      getMigratorDb(),
    );
  };
  const passar = async (j = job()) => {
    await vencer();
    return j.run(org.id);
  };
  const contar = async (tabela: string, onde = sql`true`) =>
    Number(
      (
        await sql<{ n: string }>`select count(*) as n from ${sql.table(tabela)}
          where organization_id = ${org.id} and ${onde}`.execute(getMigratorDb())
      ).rows[0]!.n,
    );
  const avisos = async () =>
    (
      await sql<{ title: string }>`select title from notifications
        where organization_id = ${org.id} and kind = 'licitacao' order by created_at, title`.execute(
        getMigratorDb(),
      )
    ).rows.map((r) => r.title);
  return { org, dona, portal, job, ctx, passar, vencer, contar, avisos };
}

describe("o mesmo certame publicado duas vezes no PNCP", () => {
  for (const [primeiro, segundo] of [
    ["saeb", "bb"],
    ["bb", "saeb"],
  ] as const) {
    it(`${primeiro} e depois ${segundo}: um lead e uma dúvida para a pessoa decidir`, async () => {
      const t = await cenario();
      t.portal.editais = [edital(primeiro)];
      expect(await t.passar()).toEqual([{ certameNovo: true, lead: "criado" }]);
      t.portal.editais = [edital(primeiro), edital(segundo)];
      expect(await t.passar()).toEqual([{ certameNovo: true, lead: "retido-por-duvida" }]);
      expect(await t.contar("leads")).toBe(1);
      expect(await t.contar("bid_doubts", sql`state = 'pendente'`)).toBe(1);
      expect(await t.contar("radar_entries", sql`classification = 'revisao'`)).toBe(1);
    });
  }

  it("as duas na mesma página, com duas passagens simultâneas: um lead", async () => {
    const t = await cenario();
    t.portal.editais = [edital("saeb"), edital("bb")];
    await t.vencer();
    await Promise.all([t.job().run(t.org.id), t.job().run(t.org.id)]);
    await t.passar();
    expect(await t.contar("leads")).toBe(1);
    expect(await t.contar("radar_entries")).toBe(2);
  });

  it("releitura do arquivo inteiro não refaz nada nem avisa de novo", async () => {
    const t = await cenario();
    t.portal.editais = [edital("saeb")];
    await t.passar();
    const antes = t.portal.pedidos.length;
    expect(await t.passar()).toEqual([]);
    expect(t.portal.pedidos.length - antes).toBe(1); // só a lista
    expect([await t.contar("leads"), await t.contar("radar_versions")]).toEqual([1, 1]);
    expect(await t.avisos()).toEqual(["Novo lead de licitação"]);
  });

  it("certame já cadastrado à mão converge: nenhum lead do Radar", async () => {
    const t = await cenario();
    const d = edital("saeb").detalhe;
    await withTenant(db, t.ctx, async (trx) => {
      const c = await registrarCertame(trx, t.org.id, {
        orgao: "Fundo Estadual de Saúde do Estado da Bahia",
        cnpjDoOrgao: "05.816.630/0001-52",
        processo: String(d.processo),
        numero: String(d.numeroCompra),
        ano: 2026,
        fonte: "manual",
        referencia: "digitado",
      });
      const lead = await trx
        .insertInto("leads")
        .values({ organization_id: t.org.id, origin: "manual", channel_handle: "telefone" })
        .returning("id")
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("bid_leads")
        .values({ organization_id: t.org.id, bid_id: c.bidId, lead_id: lead.id })
        .execute();
    });
    t.portal.editais = [edital("saeb")];
    expect(await t.passar()).toEqual([{ certameNovo: false, lead: "ja-existia" }]);
    expect([await t.contar("bids"), await t.contar("leads")]).toEqual([1, 1]);
  });
});

describe("retificação, suspensão e reabertura atualizam o mesmo lead", () => {
  it("avisa cada mudança, inclusive a reabertura, sem segundo lead", async () => {
    const t = await cenario();
    t.portal.editais = [edital("saeb")];
    await t.passar();
    for (const muda of [
      {
        objetoCompra: "Aquisição de bens comuns, retificado",
        dataAtualizacaoGlobal: "2026-12-08T10:00:00",
      },
      { situacaoCompraId: 4, dataAtualizacaoGlobal: "2026-12-09T10:00:00" },
      { situacaoCompraId: 1, dataAtualizacaoGlobal: "2026-12-10T10:00:00" },
    ]) {
      t.portal.editais = [edital("saeb", muda)];
      await t.passar();
    }
    expect([await t.contar("leads"), await t.contar("radar_versions")]).toEqual([1, 4]);
    expect(await t.avisos()).toEqual([
      "Novo lead de licitação",
      "Atualização de licitação",
      "Licitação suspensa",
      "Licitação reaberta",
    ]);
  });

  it("suspensa desde o começo não é descartada: a reabertura cria o lead e avisa", async () => {
    const t = await cenario();
    t.portal.editais = [edital("saeb", { situacaoCompraId: 4 })];
    await t.passar();
    expect(await t.contar("radar_entries", sql`classification = 'radar'`)).toBe(1);
    expect(await t.contar("leads")).toBe(0);
    t.portal.editais = [edital("saeb", { dataAtualizacaoGlobal: "2026-12-10T10:00:00" })];
    await t.passar();
    expect(await t.contar("leads")).toBe(1);
    expect(await t.avisos()).toContain("Licitação reaberta");
  });
});

describe("leitura longa e falhas", () => {
  it("1.201 itens: lê em blocos, sobrevive a reinício e só decide com todos", async () => {
    const t = await cenario();
    const e = edital("saeb");
    // Os itens reais repetidos até passar de mil, com numeração própria.
    e.itens = Array.from({ length: 1201 }, (_, i) => ({
      ...e.itens[i % e.itens.length]!,
      numeroItem: i + 1,
    }));
    t.portal.editais = [e];
    expect(await t.passar()).toEqual([]);
    expect(await t.contar("radar_entries")).toBe(0);
    expect(await t.contar("radar_pending", sql`(partial->>'pagina')::int = 3`)).toBe(1);
    expect(await t.passar(t.job())).toHaveLength(1); // outro processo: retoma da página 3
    expect(t.portal.pedidos.filter((p) => p.endsWith("/itens"))).toHaveLength(3);
    expect(await t.contar("radar_entries", sql`jsonb_array_length(notice->'itens') = 1201`)).toBe(
      1,
    );
    expect(await t.contar("radar_pending")).toBe(0);
  });

  it("edital que falha não segura os outros, fica pendente e avisa o responsável", async () => {
    const t = await cenario();
    const ruim = edital("bb");
    t.portal.editais = [ruim, edital("saeb")];
    t.portal.falhar = (p) =>
      p.includes("13937032000160") && p.includes("/itens")
        ? new Response("", { status: 500 })
        : null;
    expect(await t.passar()).toEqual([{ certameNovo: true, lead: "criado" }]);
    for (let i = 0; i < 5; i++) await t.passar();
    const s = await service.status(t.ctx);
    expect(s.pendencias).toMatchObject([{ erro: "PNCP_HTTP_500", tentativas: 6 }]);
    expect((await t.avisos()).filter((a) => a === "Licitação não pôde ser lida")).toHaveLength(1);
    t.portal.falhar = null;
    await t.passar();
    expect(await t.contar("radar_pending")).toBe(0);
    expect(await t.contar("leads")).toBe(1);
  });

  it("fora do ar e 429: espera crescente, 'dados de <data>' e nada apagado", async () => {
    const t = await cenario();
    t.portal.editais = [edital("saeb")];
    await t.passar();
    await t.passar(); // fecha a janela de ontem e a de hoje
    const bom = (await service.status(t.ctx)).dadosDe;
    expect(bom).toBeInstanceOf(Date);
    const esperas: number[] = [];
    t.portal.falhar = () => new Response("", { status: 429, headers: { "retry-after": "900" } });
    for (let i = 0; i < 2; i++) {
      await t.passar();
      const s = await service.status(t.ctx);
      expect(s.dadosDe).toEqual(bom);
      expect(s.buscas[0]).toMatchObject({ erro: "PNCP_HTTP_429", falhas: i + 1 });
      esperas.push(s.buscas[0]!.proximaTentativa.getTime() - Date.now());
    }
    expect(esperas[0]).toBeGreaterThan(890_000);
    expect([await t.contar("radar_entries"), await t.contar("leads")]).toEqual([1, 1]);
  });

  it("resposta mudada não derruba o que já está guardado", async () => {
    const t = await cenario();
    t.portal.editais = [edital("saeb")];
    await t.passar();
    t.portal.falhar = () => Response.json({ formato: "novo" });
    await t.passar();
    expect((await service.status(t.ctx)).buscas[0]!.erro).toBe("PNCP_PAGE");
    expect(await t.contar("radar_entries")).toBe(1);
  });
});

describe("isolamento, calibração e Solo", () => {
  it("duas organizações recebem o mesmo edital sem nada cruzar, e sem IA", async () => {
    const a = await cenario();
    const b = await cenario({ automatic: false });
    for (const t of [a, b]) {
      t.portal.editais = [edital("saeb")];
      await t.passar();
    }
    expect([await a.contar("leads"), await b.contar("leads")]).toEqual([1, 0]);
    const vistos = await withTenant(db, b.ctx, (trx) =>
      trx.selectFrom("radar_entries").select("organization_id").execute(),
    );
    expect(vistos).toEqual([{ organization_id: b.org.id }]);
    expect((await service.status(b.ctx)).duvidas).toBe(0);
    expect([await a.contar("ai_runs"), await b.contar("ai_runs")]).toEqual([0, 0]);

    // Prévia de calibração não cria nada.
    const antes = [await b.contar("leads"), await b.contar("radar_versions")];
    const previa = await service.preview(b.ctx, perfil(b.dona));
    expect(previa.totais.lead).toBe(1);
    expect(previa.amostra[0]!.motivos.length).toBeGreaterThan(0);
    expect([await b.contar("leads"), await b.contar("radar_versions")]).toEqual(antes);
  });
});
