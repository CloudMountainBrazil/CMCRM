import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FonteErro, type Aviso } from "../../src/modules/radar/fonte.js";
import { FontePncp } from "../../src/modules/radar/pncp.js";
import { assess, band, type Perfil } from "../../src/modules/radar/qualification.js";

/** Respostas REAIS e públicas do PNCP, lidas em 30/12/2026 (textos livres com contato removidos). */
const real = (nome: string) =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/pncp/${nome}.json`, import.meta.url), "utf8"),
  ) as Record<string, unknown>;

const pncp = new FontePncp({ pausaMs: 0 });
const perfil: Perfil = {
  terms: ["câmeras", "CFTV"],
  exclude: ["papel fotográfico"],
  ufs: ["SP"],
  modalities: [6],
  minHours: 24,
  ownerId: "",
  automatic: true,
};
const base: Aviso = {
  ...pncp.normalizar(real("ba-saeb-detalhe")),
  uf: "SP",
  objeto: "Aquisição de cameras",
  itens: [
    { numero: 2, descricao: "Camera para CFTV", orcamento: { situacao: "sigiloso", valor: null } },
  ],
  encerramento: "2027-01-12T15:00:00.000Z",
};
const agora = new Date("2026-12-29T12:00:00Z");

describe("PNCP: leitura do que o portal realmente responde", () => {
  it("normaliza as duas publicações do mesmo pregão da BA, com o ano tirado do número", () => {
    const saeb = pncp.normalizar(real("ba-saeb-detalhe"));
    const bb = pncp.normalizar(real("ba-bb-detalhe"));
    expect(bb.referencia).toBe("13937032000160-1-000007/2027");
    expect([saeb.ano, bb.ano]).toEqual([2026, 2026]);
    expect(bb.processo).toBe(saeb.processo);
    expect(bb.cnpj).not.toBe(saeb.cnpj);
    expect(saeb).toMatchObject({
      sessao: null,
      situacao: "divulgada",
      encerramento: "2027-01-19T12:00:00.000Z",
      orcamento: { situacao: "informado", valor: 6727390 },
    });
    expect(saeb.abertura).not.toBe(saeb.encerramento);
  });

  it("lê a página real de atualizações", async () => {
    const fonte = new FontePncp({
      pausaMs: 0,
      buscar: async () => Response.json(real("pagina-ba-pregao")),
    });
    const r = await fonte.ler(
      { uf: "BA", modalidade: 6, inicio: "2026-12-07", fim: "2026-12-07", pagina: 1 },
      new AbortController().signal,
    );
    expect(r.lidas).toHaveLength(10);
    expect(r.mais).toBe(true);
    for (const l of r.lidas) expect(() => fonte.normalizar(l.bruto)).not.toThrow();
  });

  it("fora do ar, 429 e resposta mudada viram código e espera, sem resposta crua", async () => {
    const pedido = { uf: "BA", modalidade: 6, inicio: "2026-12-07", fim: "2026-12-07", pagina: 1 };
    const falha = (buscar: typeof fetch) =>
      new FontePncp({ pausaMs: 0, buscar })
        .ler(pedido, new AbortController().signal)
        .then(() => null)
        .catch((e: FonteErro) => [e.codigo, e.esperarSegundos]);
    expect(
      await falha(async () => new Response("", { status: 429, headers: { "retry-after": "120" } })),
    ).toEqual(["PNCP_HTTP_429", 120]);
    expect(
      await falha(async () => {
        throw new TypeError("fetch failed");
      }),
    ).toEqual(["PNCP_FORA_DO_AR", null]);
    expect(await falha(async () => Response.json({ outro: "formato" }))).toEqual([
      "PNCP_PAGE",
      null,
    ]);
    expect(
      await falha(
        async () => new Response("<html>", { headers: { "content-type": "application/json" } }),
      ),
    ).toEqual(["PNCP_SCHEMA", null]);
  });

  it("recusa identidade que não bate com o número de controle", () => {
    expect(() => pncp.normalizar({ ...real("ba-saeb-detalhe"), sequencialCompra: 42 })).toThrow(
      "PNCP_IDENTITY",
    );
  });
});

describe("aderência explicada", () => {
  it.each([
    [39, "arquivo"],
    [40, "radar"],
    [64, "radar"],
    [65, "revisao"],
    [84, "revisao"],
    [85, "lead"],
  ] as const)("classifica o limite de %d", (score, grupo) => expect(band(score)).toBe(grupo));

  it("os dois lados de cada limite, com o motivo", () => {
    expect(assess(base, perfil, agora)).toMatchObject({
      group: "lead",
      applicable: [{ numero: 2, termo: "CFTV" }],
      adherentBudget: { valor: null, semValor: 1 },
    });
    expect(assess(base, { ...perfil, automatic: false }, agora).group).toBe("revisao");
    // Termo só no objeto (incidental) não cria lead.
    const incidental = assess(
      { ...base, itens: [{ ...base.itens[0]!, descricao: "Cadeira giratória" }] },
      perfil,
      agora,
    );
    expect(incidental.group).not.toBe("lead");
    expect(incidental.reasons).toContain("Nenhum item confirma o termo do objeto");
    // Obra mista: identifica a parte atendível e vai à revisão.
    const mista = assess(
      {
        ...base,
        objeto: "Obra mista em lote único",
        itens: [...base.itens, { ...base.itens[0]!, numero: 3, descricao: "Alvenaria" }],
      },
      perfil,
      agora,
    );
    expect(mista.group).toBe("revisao");
    expect(mista.reasons.join(" ")).toMatch(/compra mista.*indivisível/);
    // Exclusão, palavra inteira, informação ausente, antecedência.
    expect(
      assess(
        {
          ...base,
          objeto: "Papel fotográfico CFTV",
          itens: [{ ...base.itens[0]!, descricao: "papel fotográfico de CFTV" }],
        },
        perfil,
        agora,
      ).group,
    ).toBe("arquivo");
    expect(assess({ ...base, objeto: "microcameras", itens: [] }, perfil, agora).term).toBeNull();
    expect(assess({ ...base, encerramento: null }, perfil, agora).group).toBe("revisao");
    expect(assess({ ...base, itens: [] }, perfil, agora).group).toBe("revisao");
    const limite = Date.parse(base.encerramento!) - 24 * 3600000;
    expect(assess(base, perfil, new Date(limite)).eligible).toBe(true);
    expect(assess(base, perfil, new Date(limite + 1000)).eligible).toBe(false);
  });

  it("suspensa fica acompanhada; revogada sai", () => {
    const suspensa = assess({ ...base, situacao: "suspensa" }, perfil, agora);
    expect(suspensa).toMatchObject({ group: "radar", eligible: false });
    expect(suspensa.reasons).toContain("Suspensa pelo órgão: acompanhando a reabertura");
    expect(assess({ ...base, situacao: "revogada" }, perfil, agora).group).toBe("arquivo");
  });
});
