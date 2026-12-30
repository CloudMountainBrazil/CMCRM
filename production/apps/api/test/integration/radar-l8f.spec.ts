import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { withTenant } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { FonteErro, type Aviso, type Fonte, type FonteId } from "../../src/modules/radar/fonte.js";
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
} from "../helpers/test-db.js";
import { doPncp, fonte, lerTudo } from "../helpers/portais-estaduais.js";

const db = getAppDb();
const orgs: SyntheticOrg[] = [];
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});
const leads = new LeadsService(db, {} as never, {} as never);
const service = new RadarService(db, leads);

async function cenario() {
  const org = await createSyntheticOrg("l8f");
  orgs.push(org);
  const email = `dona-${randomUUID()}@l8f.test`;
  const dona = await createSyntheticUser(org, email, "org_admin");
  const ctx = { organizationId: org.id, actorUserId: dona.id };
  const profile: Perfil = {
    terms: ["fornecimento"],
    exclude: [],
    ufs: ["BA", "PE", "RS"],
    modalities: [3, 4, 5, 6, 7, 8, 9, 12],
    minHours: 24,
    automatic: true,
    ownerId: dona.id,
  };
  await service.save(ctx, profile, true, 0);
  const cfg = { profile: { ...profile, modalities: [0, ...profile.modalities] }, revision: 1 };
  const entrar = (source: FonteId, a: Aviso) =>
    withTenant(db, ctx, (t) => service.ingest(t, org.id, source, cfg, a));
  const contar = async (tabela: string, onde = sql`true`) =>
    Number(
      (
        await sql<{ n: string }>`select count(*) as n from ${sql.table(tabela)}
          where organization_id = ${org.id} and ${onde}`.execute(getMigratorDb())
      ).rows[0]!.n,
    );
  return { org, ctx, email, entrar, contar };
}

/** Prazo, item e termo que fazem o Radar criar o lead sozinho. */
const quente = (a: Aviso): Aviso => ({
  ...a,
  objeto: a.objeto + " (fornecimento)",
  situacao: "divulgada",
  encerramento: "2030-01-19T12:00:00.000Z",
  itens: [{ numero: 1, descricao: "fornecimento", orcamento: a.orcamento }],
});

/** A publicação real da SAEB na Bahia, com os campos que o teste troca. */
function daBahia(extra: Partial<Aviso> = {}): Aviso {
  const a = doPncp("ba")[0]!;
  return quente({ ...a, sistema: "BAHIA SECRETARIA DA ADMINISTRACAO", ...extra });
}

describe("a mesma compra publicada por dois sistemas, com CNPJ diferente", () => {
  it("o segundo lead fica retido para a pessoa decidir", async () => {
    const t = await cenario();
    const saeb = daBahia();
    expect((await t.entrar("pncp", saeb))?.lead).toBe("criado");
    const bb = daBahia({
      referencia: "13937032000160-1-000007/2027",
      cnpj: "13937032000160",
      orgao: "ESTADO DA BAHIA",
      numero: "0218/2026",
      chaves: [],
      sistema: "Licitações-E Banco do Brasil",
    });
    expect((await t.entrar("pncp", bb))?.lead).toBe("retido-por-duvida");
    expect(await t.contar("leads")).toBe(1);
  });
});

describe("compras diferentes do mesmo processo viram um lead cada", () => {
  it("o sistema resolve a dúvida sozinho, sem autor", async () => {
    const t = await cenario();
    for (const [i, objeto] of ["CODEINA", "CLOREXIDINA solucao alcoolica"].entries()) {
      const a = daBahia({
        referencia: `05816630000152-1-00000${i}/2026`,
        numero: `PCE191042026054${i}`,
        chaves: [],
        orcamento: { situacao: "informado", valor: 500 + i },
      });
      expect((await t.entrar("pncp", { ...a, objeto: objeto + " (fornecimento)" }))?.lead).toBe(
        "criado",
      );
    }
    expect(await t.contar("leads")).toBe(2);
    expect(await t.contar("bid_doubts", sql`state = 'diferente' and decided_by is null`)).toBe(1);
  });
});

describe("origem, itens e edital na API do lead e do certame", () => {
  it("PNCP primeiro, estado depois: fonte, data e licença gravadas; o que falta é dito", async () => {
    const estado = await lerTudo(fonte("ba"));
    const pncp = doPncp("ba")[0]!;
    const nosso = estado.find((e) => e.chaves!.some((k) => pncp.chaves!.includes(k)))!;
    const t = await cenario();
    await t.entrar("pncp", quente({ ...pncp, itens: [], arquivos: [] }));
    await t.entrar("ba", { ...quente(nosso), itens: nosso.itens });
    const lead = await sql<{
      lead_id: string;
      bid_id: string;
    }>`select lead_id, bid_id from bid_leads
      where organization_id = ${t.org.id}`.execute(getMigratorDb());
    const r = await leads.findById(t.ctx, t.email, lead.rows[0]!.lead_id);
    expect(r.licitacao?.origens).toEqual([
      expect.objectContaining({ fonte: "pncp", dadosDe: pncp.atualizadoEm }),
      expect.objectContaining({
        fonte: "ba",
        dadosDe: nosso.atualizadoEm,
        atribuicao: expect.stringContaining("dados.ba.gov.br") as string,
        licenca: "Reprodução autorizada com citação da fonte.",
      }),
    ]);
    expect(r.licitacao?.edital).toMatchObject({
      fonte: null,
      aviso: "Edital não informado pela fonte.",
    });
    expect(await service.origens(t.ctx, lead.rows[0]!.bid_id)).toEqual(r.licitacao);
    const outra = await cenario();
    await expect(service.origens(outra.ctx, lead.rows[0]!.bid_id)).rejects.toThrow(
      "certame não encontrado",
    );
  });
});

/** Fonte de teste que entrega `total` certames distintos em páginas de 200. */
function muitos(total: number): Fonte {
  const a = daBahia();
  const todos = Array.from({ length: total }, (_, i) => ({
    ...a,
    referencia: `ba:carga-${i}`,
    orgao: "ÓRGÃO " + i,
    cnpj: null,
    processo: `${i}/CARGA-${i}`,
    numero: String(i),
    chaves: [],
    indicios: [],
    versao: "v1",
  }));
  return {
    id: "ba",
    intervaloHoras: 24,
    ler: ({ pagina }) =>
      Promise.resolve({
        lidas: todos
          .slice((pagina - 1) * 200, pagina * 200)
          .map((x) => ({ referencia: x.referencia, bruto: x as unknown })),
        mais: pagina * 200 < total,
      }),
    normalizar: (b) => structuredClone(b) as Aviso,
    completar: (b) => Promise.resolve({ aviso: structuredClone(b) as Aviso }),
  };
}

describe("primeira carga", () => {
  it("centenas de certames: 10 por ciclo, aviso limitado, reinício retoma sem repetir", async () => {
    const t = await cenario();
    await sql`delete from radar_tracks where organization_id = ${t.org.id}`.execute(
      getMigratorDb(),
    );
    await sql`insert into radar_tracks (organization_id, source, uf, modality)
      values (${t.org.id}, 'ba', 'BA', 0)`.execute(getMigratorDb());
    const total = 300;
    let job = new RadarJob(db, service, [muitos(total)]);
    let antes = 0;
    for (let i = 0; i < 40; i++) {
      // Reinício no meio: outro motor, mesmo banco.
      if (i === 7) job = new RadarJob(db, service, [muitos(total)]);
      await job.run(t.org.id);
      const agora = await t.contar("leads");
      expect(agora - antes).toBeLessThanOrEqual(10);
      antes = agora;
    }
    expect(await t.contar("leads")).toBe(total);
    expect(await t.contar("radar_pending")).toBe(0);
    // 10 avisos um a um e um resumo, não 300.
    expect(await t.contar("notifications", sql`kind = 'licitacao'`)).toBe(11);
  }, 120000);

  it("429 do PNCP: nada mais é pedido até passar a espera", async () => {
    const t = await cenario();
    const pedidos: string[] = [];
    const pncp = new FontePncp({ pausaMs: 0 });
    pncp.ler = () => {
      pedidos.push("ler");
      return Promise.reject(new FonteErro("PNCP_HTTP_429", 600));
    };
    const job = new RadarJob(db, service, [pncp]);
    for (let i = 0; i < 5; i++) await job.run(t.org.id);
    expect(pedidos).toHaveLength(1);
    expect(
      await t.contar("radar_tracks", sql`source = 'pncp' and next_run > now() + interval '9 min'`),
    ).toBeGreaterThanOrEqual(5);
  });
});
