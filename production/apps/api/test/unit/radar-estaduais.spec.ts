import { describe, expect, it } from "vitest";
import { chavesPncp, num } from "../../src/modules/radar/chaves.js";
import { csv } from "../../src/modules/radar/estaduais/leitura.js";
import { FontePe } from "../../src/modules/radar/estaduais/pe.js";
import {
  AGORA,
  csvDe,
  doPncp,
  fonte,
  lerTudo,
  real,
  rotas,
  servir,
  zipDe,
} from "../helpers/portais-estaduais.js";

const comum = (a: string[] = [], b: string[] = []) => a.filter((x) => b.includes(x));

describe("cada fonte lê a resposta real e reconhece a publicação do PNCP do mesmo certame", () => {
  for (const uf of ["pe", "pb", "rs", "ba", "rj", "es"] as const) {
    it(`${uf.toUpperCase()}: chave exata da ficha`, async () => {
      const estado = await lerTudo(fonte(uf));
      const pncp = doPncp(uf);
      for (const p of pncp) {
        const pares = estado.filter((e) => comum(e.chaves, p.chaves).length);
        expect(pares, p.referencia).toHaveLength(1);
      }
      for (const e of estado) {
        expect(e.referencia.startsWith(uf + ":")).toBe(true);
        expect(e.orgao).not.toBe("");
        expect(Date.parse(e.atualizadoEm)).toBeGreaterThan(0);
      }
    });
  }

  it("edital: PE e RS trazem, PB só o link; RJ, ES e BA não trazem", async () => {
    const arquivos = async (uf: Parameters<typeof fonte>[0]) =>
      (await lerTudo(fonte(uf))).flatMap((a) => a.arquivos.map((f) => f.url));
    expect((await arquivos("pe"))[0]).toMatch(/portal\.tce\.pe\.gov\.br.*idDocumento=\d+/);
    expect((await arquivos("rs"))[0]).toMatch(/^https:\/\/portal\.tce\.rs\.gov\.br\//);
    expect((await arquivos("pb"))[0]).toMatch(/centraldecompras\.pb\.gov\.br/);
    for (const uf of ["rj", "es", "ba"] as const) expect(await arquivos(uf)).toEqual([]);
  });

  it("PB: nunca pede nada ao servidor de arquivos, que recusa robôs", async () => {
    const pedidos: string[] = [];
    await lerTudo(fonte("pb", servir(rotas("pb"), pedidos)));
    expect(pedidos.every((u) => u.startsWith("https://api.dados.pb.gov.br/"))).toBe(true);
  });

  it("itens onde a fonte os dá: RJ e ES", async () => {
    for (const uf of ["rj", "es"] as const)
      expect((await lerTudo(fonte(uf)))[0]!.itens.length, uf).toBeGreaterThan(0);
  });
});

describe("falhas: nada entra pela metade", () => {
  const pedir = (f: ReturnType<typeof fonte>) => lerTudo(f);

  it("coluna que sumiu, resposta truncada, fora do ar e origem estranha", async () => {
    const semColuna = zipDe({
      "VW_PROC_AQUISICAO_LIC_REQ.csv": csvDe([{ Outra: "1" }], ";"),
    });
    await expect(
      pedir(
        fonte(
          "ba",
          servir(() => semColuna),
        ),
      ),
    ).rejects.toThrow("BA_COLUNAS");
    const truncada = Buffer.from(
      JSON.stringify({ resposta: { conteudo: [], tamanhoResultado: 100, limiteResultado: 100 } }),
    );
    await expect(
      pedir(new FontePe({ buscar: servir(() => truncada), pausaMs: 0 })),
    ).rejects.toThrow("PE_TRUNCADO");
    await expect(
      pedir(
        fonte(
          "rj",
          servir(() => null),
        ),
      ),
    ).rejects.toThrow("RJ_HTTP_404");
    const desvio = async () =>
      new Response("", { status: 302, headers: { location: "https://exemplo.invalid/x" } });
    await expect(pedir(fonte("es", desvio))).rejects.toThrow("ES_ORIGEM");
  });

  it("publicação antiga, sem abertura por vir, não é oportunidade", async () => {
    const f = new FontePe({
      buscar: servir(rotas("pe")),
      pausaMs: 0,
      agora: () => new Date("2027-06-01T00:00:00Z"),
    });
    expect(await lerTudo(f)).toEqual([]);
    expect(AGORA().getUTCFullYear()).toBe(2026);
  });
});

describe("leitor de CSV e chaves", () => {
  it("aspas, separador e quebra de linha dentro do campo, em pedaços; só as colunas pedidas", async () => {
    const texto = '\uFEFFa;CPF;b\r\n"x;""y""\r\nz";11122233344;  w  \r\n';
    const partes = [...Buffer.from(texto)].map((b) => Uint8Array.of(b));
    const lidas = [];
    for await (const l of csv(partes, { sigla: "T", separador: ";", colunas: ["a", "b"] }))
      lidas.push(l);
    expect(lidas).toEqual([{ a: 'x;"y"\r\nz', b: "w" }]);
  });

  it("números escritos de formas diferentes viram o mesmo", () => {
    for (const [n, esperado] of [
      ["0589/2026", "589"],
      ["19180PE2182026", "218"],
      ["25000-021", "21"],
      ["PE0113/26 R2", "113"],
      ["077/2026-1", "77"],
      ["9516.996203", "996203"],
    ] as const)
      expect(num(n, 2026), n).toBe(esperado);
  });

  it("PE com processo e ano grudados (publicação real) e número longo do Licitações-e", () => {
    const base = { uf: "PE", cnpj: "10572022000180", ano: 2026, controle: "c", linkOrigem: null };
    expect(
      chavesPncp({ ...base, processo: "07822026.AC-19.PE.0499SADFESPE", numero: "235" }).chaves,
    ).toContain("pe:10572022000180:782:499:2026");
    // "005/2026" de órgãos diferentes sob o CNPJ único do Estado não é "Processo de Aquisição".
    expect(chavesPncp({ ...base, uf: "BA", processo: null, numero: "005/2026" }).chaves).toEqual(
      [],
    );
    expect(
      chavesPncp({ ...base, uf: "BA", processo: "123456", numero: "005/2026" }).chaves,
    ).toEqual(["ba:sei:123456:5:2026"]);
  });

  it("sem número de processo, nenhuma chave: nunca une sozinha", () => {
    for (const uf of ["RS", "PB", "PE", "BA", "RJ", "ES"])
      expect(
        chavesPncp({
          uf,
          cnpj: "42498600000171",
          processo: null,
          numero: "19180PE2182026",
          ano: 2026,
          controle: "c",
          linkOrigem: "x?idLic=1",
        }),
      ).toEqual({ chaves: [], indicios: [] });
    expect(real<Record<string, unknown[]>>("pncp").pe).toHaveLength(2);
  });
});

describe("PE: itens do orçamento pela remessa", () => {
  const responder = (cabecalho: object) =>
    new FontePe({
      pausaMs: 0,
      buscar: servir((url) => {
        const conteudo = url.includes("LicitacoesDocumentos")
          ? []
          : url.includes("Orcamento")
            ? [{ itemDescricao: "Curativo", ValorTotal: "10.50" }]
            : [cabecalho];
        return Buffer.from(JSON.stringify({ resposta: { conteudo } }), "latin1");
      }),
    });
  const aviso = { referencia: "pe:123", processo: "5171/2025", arquivos: [], itens: [] };
  const detalhar = async (cabecalho: object) =>
    (
      await (
        responder(cabecalho) as unknown as {
          detalhar(a: typeof aviso, s: AbortSignal): Promise<{ itens: unknown[] }>;
        }
      ).detalhar(structuredClone(aviso), AbortSignal.timeout(5000))
    ).itens;

  it("mesmo processo: os itens entram", async () => {
    expect(await detalhar({ numeroContratacao: "5171", anoContratacao: "2025" })).toEqual([
      { numero: 1, descricao: "Curativo", orcamento: { situacao: "informado", valor: 10.5 } },
    ]);
  });

  it("outro processo sob o mesmo código: nada entra", async () => {
    expect(await detalhar({ numeroContratacao: "9", anoContratacao: "2025" })).toEqual([]);
  });
});
