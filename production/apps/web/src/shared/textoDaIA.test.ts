import { describe, expect, it } from "vitest";
import { FALHA_GENERICA, textoDaIA, textoDeFalha } from "./textoDaIA.js";
import { findRawIdentifiers } from "./assertNoRawIdentifiers.js";

describe("texto da IA sem nome interno", () => {
  it("troca campo e ferramenta por palavra de gente", () => {
    const saida = textoDaIA(
      "`daysSinceLastContact` = 12 (get_opportunity); nextAction vazio; status sem_provedor",
    );
    expect(saida).toContain("dias sem contato = 12");
    expect(saida).toContain("próxima ação vazio");
    expect(findRawIdentifiers(saida)).toEqual([]);
  });

  it("evidência crua vira frase em português, com data e nome do agente", () => {
    const saida = textoDaIA(
      "inteligencia-oportunidade: get_opportunity.daysSinceLastContact=220, lastContactAt=2026-03-07T12:00:00Z, status='aberta' (id 0b9c6a52-1d2e-4f3a-9b8c-7d6e5f4a3b2c)",
    );
    expect(saida).toBe(
      "Inteligência de Oportunidade: dias sem contato: 220, último contato: 07/03/2026, situação: aberta",
    );
  });

  it("não mexe em texto comum", () => {
    expect(textoDaIA("Cliente usa iPhone e pediu desconto de 10%.")).toBe(
      "Cliente usa iPhone e pediu desconto de 10%.",
    );
  });

  it("falha de máquina vira frase; falha de gente fica", () => {
    expect(textoDeFalha("Activity task failed: whisper-1 HTTP 500")).toBe(FALHA_GENERICA);
    expect(textoDeFalha("O arquivo foi recusado pelo antivírus.")).toBe(
      "O arquivo foi recusado pelo antivírus.",
    );
    expect(textoDeFalha(null)).toBe(FALHA_GENERICA);
  });
});

/**
 * Barra os próximos: nenhum texto fixo da tela cita peça interna do produto. Se este teste
 * apontar um arquivo, escreva o que a PESSOA precisa saber, sem o nome da peça.
 */
const fontes = import.meta.glob<string>(["../**/*.tsx", "../**/*.ts", "!../**/*.test.*"], {
  eager: true,
  import: "default",
  query: "?raw",
});
// Caminho de rota (`/billing/ai-proxy-test`) e chave de agente (`sistema:…`) não são texto de tela.
const PECA_INTERNA =
  /(?<![/:\w-])\b(Temporal|[Ww]hisper|ClamAV|[Ee]mbeddings?|IAcache|ai-proxy|Kysely|Redis)\b/;

describe("link do copiloto", () => {
  it("mantém o destino inteiro, com o identificador", () => {
    const link = "[Ver oportunidade](/app/opportunities/87abcd45-9b1c-497c-9d82-da73a8aa6e65)";
    expect(textoDaIA(`Válida até 2027-01-15. ${link}`)).toBe(`Válida até 15/01/2027. ${link}`);
  });
});

describe("nenhuma tela cita peça interna", () => {
  it("fora de comentário, o código da tela não escreve o nome", () => {
    const achados: string[] = [];
    for (const [arquivo, texto] of Object.entries(fontes)) {
      const semComentarios = texto
        .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
        .split("\n")
        .map((linha) => (linha.trimStart().startsWith("//") ? "" : linha));
      semComentarios.forEach((linha, i) => {
        if (PECA_INTERNA.test(linha) && !arquivo.endsWith("textoDaIA.ts")) {
          achados.push(`${arquivo}:${i + 1}`);
        }
      });
    }
    expect(achados).toEqual([]);
  });

  it("todo texto de IA e de falha passa pela tradução antes da tela", () => {
    const CRU =
      /\{\s*(?:String\()?(?:[\w?.]+\.)?(?:evidence|processingError|briefingSummary|output\??\.summary|item\.reason|item\.detail)\)?\s*\}/;
    const achados: string[] = [];
    for (const [arquivo, texto] of Object.entries(fontes)) {
      texto.split("\n").forEach((linha, i) => {
        if (CRU.test(linha)) achados.push(`${arquivo}:${i + 1}`);
      });
    }
    expect(achados).toEqual([]);
  });

  it("risco e motivo de risco também passam pela tradução", () => {
    // O risco gravado pela IA chega à tela por estes campos.
    const RISCO = /\.why\.join\(|risks[^;\n]*\.join\(|factor\.label\b|f\.label\)\.join/;
    const achados: string[] = [];
    for (const [arquivo, texto] of Object.entries(fontes)) {
      texto.split("\n").forEach((linha, i) => {
        if (arquivo.endsWith(".tsx") && RISCO.test(linha) && !linha.includes("textoDaIA(")) {
          achados.push(`${arquivo}:${i + 1}`);
        }
      });
    }
    expect(achados).toEqual([]);
  });

  it("nenhum texto promete que a meta pessoal é vista só pelo dono", () => {
    const achados = Object.entries(fontes)
      .filter(([, texto]) => /(visíve(l|is) só para você|só você (vê|enxerga))/i.test(texto))
      .map(([arquivo]) => arquivo);
    expect(achados).toEqual([]);
  });
});
