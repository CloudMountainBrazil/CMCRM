import { describe, expect, it } from "vitest";
import {
  CAMPOS_DO_EDITAL,
  resolverValoresPorPrecedencia,
  type SugestaoDeCampo,
} from "../../src/modules/presales/presales-sheet.js";

/**
 * Fase 2, tarefa C10 (ADR 0015 §3) — a precedência que decide o que `rascunharFicha` herda de
 * `opportunity_enrichment_suggestions` sem pagar IA de novo: `aceito` mais recente > `sugerido`
 * mais recente > campo vazio. Função pura, sem banco — o que este teste cobre é exatamente o que
 * a integração (C2) vai herdar sem precisar mockar Kysely.
 */
function sugestao(parcial: Partial<SugestaoDeCampo> & { field: string }): SugestaoDeCampo {
  return {
    value: "valor",
    status: "sugerido",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...parcial,
  };
}

describe("resolverValoresPorPrecedencia (C10)", () => {
  it("aceito vence sugerido mais recente no mesmo campo", () => {
    const { valores } = resolverValoresPorPrecedencia([
      sugestao({
        field: "deadline",
        value: "2026-05-01",
        status: "aceito",
        createdAt: new Date("2026-01-01"),
      }),
      sugestao({
        field: "deadline",
        value: "2026-06-01",
        status: "sugerido",
        createdAt: new Date("2026-02-01"),
      }),
    ]);
    expect(valores.deadline).toBe("2026-05-01");
  });

  it("entre dois `aceito` do mesmo campo, vence o mais recente", () => {
    const { valores } = resolverValoresPorPrecedencia([
      sugestao({
        field: "vertical",
        value: "Saúde",
        status: "aceito",
        createdAt: new Date("2026-01-01"),
      }),
      sugestao({
        field: "vertical",
        value: "Governo",
        status: "aceito",
        createdAt: new Date("2026-03-01"),
      }),
    ]);
    expect(valores.vertical).toBe("Governo");
  });

  it("entre dois `sugerido` do mesmo campo, vence o mais recente", () => {
    const { valores } = resolverValoresPorPrecedencia([
      sugestao({
        field: "description",
        value: "primeira leitura",
        createdAt: new Date("2026-01-01"),
      }),
      sugestao({
        field: "description",
        value: "segunda leitura",
        createdAt: new Date("2026-03-01"),
      }),
    ]);
    expect(valores.description).toBe("segunda leitura");
  });

  it("campo sem nenhuma sugestão fica vazio (nunca inventa valor)", () => {
    const { valores } = resolverValoresPorPrecedencia([
      sugestao({ field: "deadline", status: "aceito" }),
    ]);
    expect(valores.vertical).toBeUndefined();
    expect(valores.description).toBeUndefined();
    expect(valores.procurement_modality).toBeUndefined();
    expect(valores.procurement_subtype).toBeUndefined();
  });

  it("`rejeitado` nunca alimenta a ficha, mesmo sendo a única sugestão do campo", () => {
    const { valores } = resolverValoresPorPrecedencia([
      sugestao({ field: "deadline", value: "2026-05-01", status: "rejeitado" }),
    ]);
    expect(valores.deadline).toBeUndefined();
  });

  it("status desconhecido/futuro (ex. 'superada', que a C2 introduz em paralelo) nunca alimenta a ficha", () => {
    const { valores } = resolverValoresPorPrecedencia([
      sugestao({ field: "deadline", value: "2026-05-01", status: "superada" }),
    ]);
    expect(valores.deadline).toBeUndefined();
  });

  it("campo fora do recorte do edital (ex. 'risks', que vem do CNPJ) é ignorado pela ficha", () => {
    const { valores, existeSugestaoDoEdital } = resolverValoresPorPrecedencia([
      sugestao({ field: "risks", value: "situação cadastral irregular", status: "sugerido" }),
    ]);
    expect(valores).toEqual({});
    // uma sugestão de risco por CNPJ não significa que um edital foi processado — sem isto,
    // `rascunharFicha` pularia a IA por engano numa oportunidade sem nenhum documento.
    expect(existeSugestaoDoEdital).toBe(false);
  });

  it("existeSugestaoDoEdital é true havendo ao menos uma linha nos 5 campos do edital, mesmo sem nenhum 'aceito'/'sugerido' vencedor", () => {
    const { existeSugestaoDoEdital } = resolverValoresPorPrecedencia([
      sugestao({ field: "deadline", status: "rejeitado" }),
    ]);
    expect(existeSugestaoDoEdital).toBe(true);
  });

  it("existeSugestaoDoEdital é false sem nenhuma linha (nenhum edital processado)", () => {
    const { existeSugestaoDoEdital, valores } = resolverValoresPorPrecedencia([]);
    expect(existeSugestaoDoEdital).toBe(false);
    expect(valores).toEqual({});
  });

  it("resolve todos os 5 campos do edital de uma vez, cada um com sua própria disputa", () => {
    const { valores } = resolverValoresPorPrecedencia([
      sugestao({ field: "vertical", value: "Educação", status: "aceito" }),
      sugestao({
        field: "description",
        value: "Fornecimento de equipamentos.",
        status: "sugerido",
      }),
      sugestao({ field: "deadline", value: "2026-08-15", status: "aceito" }),
      sugestao({ field: "procurement_modality", value: "Pregão Eletrônico", status: "sugerido" }),
      sugestao({ field: "procurement_subtype", value: "Menor Preço", status: "aceito" }),
    ]);
    expect(Object.keys(valores).sort()).toEqual([...CAMPOS_DO_EDITAL].sort());
  });
});
