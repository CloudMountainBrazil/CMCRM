import { describe, expect, it } from "vitest";
import type { Aviso, FonteId } from "../../src/modules/radar/fonte.js";
import { certamesDiferentes } from "../../src/modules/radar/mesmo-certame.js";
import { fonte, real, rotas, servir } from "../helpers/portais-estaduais.js";

type Linha = Record<string, string>;
const pagina = (uf: string) => ({ uf, modalidade: 0, inicio: "", fim: "", pagina: 1 });
const ler = async (uf: Exclude<FonteId, "pncp">, anos: number[], quando: string) => {
  // Um certame por ano, com identificador próprio e abertura ainda por vir.
  const [campo, chaveDaFixture] = {
    pe: ["CODIGOPL", "licitacoes"],
    pb: ["numeroProcesso", "contratacoes"],
    es: ["IdLicitacao", "licitacoes"],
    rs: ["ANO_LICITACAO", "licitacao"],
  }[uf as "pe"]!;
  const base = (real<Record<string, Linha[]>>(uf)[chaveDaFixture!] ?? [])[0]!;
  const porAno = (ano: number): Linha[] => [
    {
      ...base,
      [campo!]: uf === "pb" ? `25.000.000001.${ano}` : String(ano),
      ...(uf === "pe" ? { DATASESSAOABERTURA: "20/03/2027", SITUACAOLICITACAO: "Aberta" } : {}),
      ...(uf === "pb" ? { dataAbertura: "2027-03-20" } : {}),
      ...(uf === "es" ? { DataAbertura: "20/03/2027 10:00:00", Situacao: "Em Andamento" } : {}),
      ...(uf === "rs" ? { DT_ABERTURA: "2027-03-20" } : {}),
    },
  ];
  const pedidos: string[] = [];
  const f = fonte(uf, servir(rotas(uf, anos, porAno), pedidos), () => new Date(quando));
  const r = await f.ler(pagina(uf.toUpperCase()), AbortSignal.timeout(10000));
  return { lidas: r.lidas.length, aviso: r.aviso, pedidos };
};

describe("virada do ano (PE, PB, ES e RS separam por ano; BA e RJ não)", () => {
  for (const uf of ["pe", "pb", "es", "rs"] as const) {
    const sigla = uf.toUpperCase();
    it(`${sigla} em 31/12: o ano corrente, sem aviso`, async () => {
      expect(await ler(uf, [2026], "2026-12-31T20:00:00-03:00")).toMatchObject({
        lidas: 1,
        aviso: undefined,
      });
    });
    it(`${sigla} em 01/01 sem arquivo novo: lê o ano anterior e avisa`, async () => {
      expect(await ler(uf, [2026], "2027-01-01T08:00:00-03:00")).toMatchObject({
        lidas: 1,
        aviso: `${sigla}_SEM_ARQUIVO_2027`,
      });
    });
    it(`${sigla} em 15/01: os dois anos`, async () => {
      expect(await ler(uf, [2026, 2027], "2027-01-15T08:00:00-03:00")).toMatchObject({
        lidas: 2,
        aviso: undefined,
      });
    });
    it(`${sigla} sem nenhum dos dois: erro, nada entra`, async () => {
      await expect(ler(uf, [2024], "2027-01-15T08:00:00-03:00")).rejects.toThrow(
        `${sigla}_SEM_ARQUIVO_2027`,
      );
    });
  }

  it("ES: o endereço do ano vem do link da página oficial, sem /api/", async () => {
    const { pedidos } = await ler("es", [2026, 2027], "2027-01-15T08:00:00-03:00");
    expect(pedidos.some((u) => u.endsWith("licitacoes-2027.csv"))).toBe(true);
    expect(pedidos.filter((u) => u.includes("/api/"))).toEqual([]);
  });
});

describe("itens onde a própria fonte os publica", () => {
  const itens = async (uf: "rs" | "ba" | "pb") => {
    const f = fonte(uf);
    const r = await f.ler(pagina(uf.toUpperCase()), AbortSignal.timeout(10000));
    return r.lidas.flatMap((l) => f.normalizar(l.bruto).itens);
  };
  it("RS e BA do próprio arquivo, com aspas soltas no nome", async () => {
    expect((await itens("rs")).map((i) => i.descricao)).toEqual(["Microscópio de bancada"]);
    expect(await itens("ba")).toEqual([
      expect.objectContaining({
        descricao: 'Tubo de 1/2" polegada, "rígido", para uso em laboratorio',
        orcamento: { situacao: "informado", valor: 384.8 },
      }),
    ]);
  });
  it("PB: a linha repetida por fornecedor conta uma vez", async () => {
    expect(await itens("pb")).toHaveLength(1);
  });
});

/** Campos reais de publicações do PNCP (BA e RS, 07 a 11/12/2026). */
const pub = (
  numero: string,
  processo: string,
  objeto: string,
  valor: number,
  extra: Partial<Aviso> = {},
) =>
  ({
    numero,
    processo,
    objeto,
    ano: 2026,
    cnpj: "05816630000152",
    unidade: "19104",
    modalidade: 8,
    sistema: "BAHIA SECRETARIA DA ADMINISTRACAO",
    orcamento: { situacao: "informado", valor },
    ...extra,
  }) as Aviso;
const P = "019208542026021805415";

describe("par em dúvida só é liberado com prova", () => {
  it("compras diferentes do mesmo processo (um código e um item cada)", () => {
    expect(
      certamesDiferentes(
        pub("PCE1910420260547", P, "CODEINA", 1890.36),
        pub("PCE1910420260544", P, "CLOREXIDINA 2 solucao alcoolica almotolia 100ml", 577.5),
      ),
    ).toBe(true);
    // Mesmo texto genérico: o código do sistema e o valor separam.
    expect(
      certamesDiferentes(
        pub("RS21015332026", P, "Serviços de Telefonia Fixa e Móvel", 12000),
        pub("RS21015262026", P, "Serviços de Telefonia Fixa e Móvel", 1840),
      ),
    ).toBe(true);
  });

  it("na incerteza continua retido", () => {
    const base = pub("021", "008341/2026", "Registro de preços de gêneros perecíveis", 58040670);
    // Outro número, mesmo objeto, um com valor zero.
    expect(
      certamesDiferentes(base, {
        ...base,
        numero: "020",
        orcamento: { situacao: "zero", valor: 0 },
      }),
    ).toBe(false);
    // Outro sistema (a mesma compra republicada pelo Licitações-e), com texto e número diferentes.
    expect(
      certamesDiferentes(
        pub("19180PE2182026", P, "Aquisição de bens comuns", 6727390),
        pub("0218/2026", P, "Aquisição de medicamentos (MICOFENOLATO)", 6727390, {
          sistema: "Licitações-E Banco do Brasil",
        }),
      ),
    ).toBe(false);
    // Valor igual, ou sistema não informado.
    expect(certamesDiferentes(pub("1", P, "Cadeiras", 10), pub("2", P, "Notebooks", 10))).toBe(
      false,
    );
    expect(
      certamesDiferentes(
        pub("1", P, "Cadeiras", 10, { sistema: null }),
        pub("2", P, "Notebooks", 20, { sistema: null }),
      ),
    ).toBe(false);
  });

  it("mesmo número em processos sem relação de unidades diferentes é outra compra", () => {
    const a = pub("44", "63026.002685/2026-06", "Seguro automotivo para viaturas", 59233.92, {
      unidade: "781330",
    });
    const b = pub("44", "63979.000697/2026-29", "Ventiladores e exaustor axial", 3228.57, {
      unidade: "730010",
    });
    expect(certamesDiferentes(a, b)).toBe(true);
    expect(certamesDiferentes(a, { ...b, unidade: "781330" })).toBe(false);
  });
});
