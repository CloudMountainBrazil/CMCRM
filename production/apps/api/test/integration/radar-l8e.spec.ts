import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { withTenant } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import type { Aviso, FonteId } from "../../src/modules/radar/fonte.js";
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
import { doPncp, fonte, lerTudo, rotas, servir } from "../helpers/portais-estaduais.js";

/** O mesmo certame no PNCP e no portal do estado, sobre respostas reais: um lead, duas origens. */
const db = getAppDb();
const orgs: SyntheticOrg[] = [];
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});
const service = new RadarService(db, new LeadsService(db, {} as never, {} as never));
type Estado = Exclude<FonteId, "pncp">;

/** Prazo, item e termo que fazem o Radar criar o lead sozinho: o que se testa é a identidade. */
const quente = (a: Aviso): Aviso => ({
  ...a,
  objeto: "Fornecimento. " + a.objeto,
  situacao: "divulgada",
  encerramento: "2030-01-19T12:00:00.000Z",
  itens: [{ numero: 1, descricao: "fornecimento", orcamento: a.orcamento }],
});

async function cenario(uf: Estado, extra: Partial<Perfil> = {}) {
  const org = await createSyntheticOrg("l8e");
  orgs.push(org);
  const dona = await createSyntheticUser(org, `dona-${randomUUID()}@l8e.test`, "org_admin");
  const ctx = { organizationId: org.id, actorUserId: dona.id };
  const profile: Perfil = {
    terms: ["fornecimento"],
    exclude: [],
    ufs: [uf.toUpperCase()],
    modalities: [3, 4, 5, 6, 7, 8, 9, 12],
    minHours: 24,
    automatic: true,
    ownerId: dona.id,
    fontes: [uf],
    ...extra,
  };
  await service.save(ctx, profile, true, 0);
  // As estaduais usam modalidade 0 quando não há equivalente; o perfil do teste a aceita.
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
  return { org, ctx, profile, entrar, contar };
}

async function par(uf: Estado) {
  const estado = await lerTudo(fonte(uf));
  const pncp = doPncp(uf)[0]!;
  const nosso = estado.find((e) => e.chaves!.some((k) => pncp.chaves!.includes(k)))!;
  return { nosso: quente(nosso), pncp: quente(pncp) };
}

describe("um certame, um lead, duas origens (seis estados)", () => {
  for (const uf of ["pe", "pb", "rs", "ba", "rj", "es"] as const) {
    it(`${uf}: PNCP depois, estado depois e os dois ao mesmo tempo`, async () => {
      const { nosso, pncp } = await par(uf);
      const ordens = [
        [
          [uf, nosso],
          ["pncp", pncp],
        ],
        [
          ["pncp", pncp],
          [uf, nosso],
        ],
      ] as const;
      for (const ordem of ordens) {
        const t = await cenario(uf);
        expect((await t.entrar(ordem[0][0], ordem[0][1]))?.lead).toBe("criado");
        expect((await t.entrar(ordem[1][0], ordem[1][1]))?.lead).toBe("ja-existia");
        // Releitura inteira: nada de novo.
        for (const [f, a] of ordem) await t.entrar(f, a);
        expect([
          await t.contar("bids"),
          await t.contar("leads"),
          await t.contar("bid_origins"),
          await t.contar("bid_doubts"),
        ]).toEqual([1, 1, 2, 0]);
      }
      const t = await cenario(uf);
      await Promise.all([t.entrar(uf, nosso), t.entrar("pncp", pncp)]);
      expect([await t.contar("bids"), await t.contar("leads")]).toEqual([1, 1]);
    });
  }

  it("o lead que nasce do estado diz a origem, a data, a licença e que o PNCP ainda não o mostrou", async () => {
    const { nosso } = await par("pb");
    const t = await cenario("pb");
    await t.entrar("pb", nosso);
    const r = await sql<{ n: string }>`select count(*) as n from radar_entries
      where organization_id = ${t.org.id} and notice->>'fonte' = 'pb'`.execute(getMigratorDb());
    expect(Number(r.rows[0]!.n)).toBe(1);
    const s = await service.status(t.ctx);
    expect(s.portais.find((p) => p.id === "pb")).toMatchObject({
      ligado: true,
      dadosDe: nosso.atualizadoEm,
      atribuicao: expect.stringContaining("CC BY 4.0") as string,
    });
  });
});

describe("semelhança parcial: a pessoa decide", () => {
  it("mesmo processo com outro número não vira segundo lead nem junta calado", async () => {
    const { nosso, pncp } = await par("rs");
    const t = await cenario("rs");
    await t.entrar("pncp", pncp);
    const r = await t.entrar("rs", {
      ...nosso,
      referencia: "rs:outra",
      numero: "9999",
      chaves: ["rs:nenhuma"],
    });
    expect(r?.lead).toBe("retido-por-duvida");
    expect([await t.contar("bids"), await t.contar("leads")]).toEqual([2, 1]);
    expect(await t.contar("bid_doubts", sql`state = 'pendente'`)).toBe(1);
  });

  it("chave exata com dois candidatos (BA publicada duas vezes no PNCP): não une", async () => {
    const { nosso, pncp } = await par("ba");
    const t = await cenario("ba");
    await t.entrar("pncp", pncp);
    // Segunda publicação da mesma compra, como a do Licitações-e: outro órgão e controle.
    await t.entrar("pncp", {
      ...pncp,
      referencia: "13937032000160-1-000007/2027",
      cnpj: "13937032000160",
      orgao: "ESTADO DA BAHIA",
      numero: "0235/2026",
    });
    await t.entrar("ba", nosso);
    expect(await t.contar("leads")).toBe(1);
    expect(await t.contar("bid_doubts", sql`state = 'pendente'`)).toBeGreaterThanOrEqual(2);
  });

  it("estado primeiro: as duas publicações do PNCP entram no mesmo certame pela chave", async () => {
    const { nosso, pncp } = await par("ba");
    const t = await cenario("ba");
    await t.entrar("ba", nosso);
    await t.entrar("pncp", pncp);
    await t.entrar("pncp", {
      ...pncp,
      referencia: "13937032000160-1-000007/2027",
      cnpj: "13937032000160",
      orgao: "ESTADO DA BAHIA",
    });
    expect([
      await t.contar("bids"),
      await t.contar("leads"),
      await t.contar("bid_origins"),
    ]).toEqual([1, 1, 3]);
  });

  it("ES: códigos E-Docs diferentes do mesmo órgão não geram dúvida falsa (0231)", async () => {
    const { nosso } = await par("es");
    const t = await cenario("es");
    for (const [i, processo] of ["2026-QQ3P7", "2026-QQX37"].entries())
      await t.entrar("es", {
        ...nosso,
        referencia: "es:teste" + i,
        processo,
        numero: String(i + 1),
        chaves: [],
        indicios: [],
      });
    expect([await t.contar("bids"), await t.contar("bid_doubts")]).toEqual([2, 0]);
  });
});

describe("liga e desliga por organização; uma fonte fora não para as outras", () => {
  it("o motor lê o portal ligado uma vez por dia e a falha de um não segura o outro", async () => {
    const t = await cenario("pe", { ufs: ["PE", "RJ"], fontes: ["pe", "rj"] });
    const job = new RadarJob(db, service, [
      fonte("pe", servir(rotas("pe"))),
      fonte(
        "rj",
        servir(() => null),
      ),
    ]);
    // Cada passagem lê uma busca; as do PNCP não têm leitor neste motor e ficam reservadas.
    for (let i = 0; i < 20; i++) await job.run(t.org.id);
    const s = await service.status(t.ctx);
    const pe = s.buscas.find((b) => b.source === "pe")!;
    expect(pe.erro).toBeNull();
    expect(pe.proximaTentativa.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(s.portais.find((p) => p.id === "rj")!.erro).toBe("RJ_HTTP_404");
    expect(await t.contar("radar_entries")).toBe(2);
    expect(await t.contar("radar_pending")).toBe(0);

    await service.save(t.ctx, { ...t.profile, fontes: [] }, true, 1);
    expect(await t.contar("radar_tracks", sql`source <> 'pncp'`)).toBe(0);
    expect(await t.contar("radar_entries")).toBe(2);
  });

  it("portal de um estado que a empresa não atende é recusado; outra organização não liga junto", async () => {
    const t = await cenario("pe");
    await expect(service.save(t.ctx, { ...t.profile, fontes: ["es"] }, true, 1)).rejects.toThrow(
      "inclua o estado",
    );
    const outra = await cenario("es", { fontes: [] });
    expect(await outra.contar("radar_tracks", sql`source <> 'pncp'`)).toBe(0);
    expect(await t.contar("radar_tracks", sql`source = 'pe'`)).toBe(1);
  });
});
