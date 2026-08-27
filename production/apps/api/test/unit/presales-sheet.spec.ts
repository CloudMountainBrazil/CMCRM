import { describe, expect, it } from "vitest";
import {
  CAMPOS_OBRIGATORIOS,
  faltamNaFicha,
  MODOS_DE_ORIENTACAO,
  normalizarFichaDaIa,
} from "../../src/modules/presales/presales-sheet.js";

/**
 * F2 do doc 16 (D09) — a ficha, e o que ela recusa.
 *
 * O caminho feliz da ficha já é exercitado pela prova de execução real (a IA de verdade lendo um
 * edital de verdade). O que só um teste dá é a lista de recusas, uma a uma: é a recusa que carrega
 * a decisão "ficha incompleta não envia", e um envio que funciona não prova nenhuma delas.
 */
const completa = {
  title: "Registro de preços",
  vertical: "Governo",
  description: "Fornecimento e instalação.",
  deadline: "2026-09-30",
  proposal_validity_date: "2026-12-31",
  ai_orientation_mode: "Vendor-neutral" as const,
};

describe("a ficha que o PreSales exige (D09)", () => {
  it("os obrigatórios são exatamente os `required` do contrato", () => {
    // Se a spec mudar e este teste não, o CMCRM passa a recusar (ou a deixar passar) campo que o
    // outro lado não pede — e a divergência só apareceria como 422 na cara do vendedor.
    expect(CAMPOS_OBRIGATORIOS).toEqual([
      "title",
      "vertical",
      "description",
      "deadline",
      "proposal_validity_date",
      "ai_orientation_mode",
    ]);
  });

  it("ficha completa não tem nada faltando", () => {
    expect(faltamNaFicha(completa)).toEqual([]);
  });

  it("cada obrigatório ausente é cobrado pelo nome, em português", () => {
    for (const campo of CAMPOS_OBRIGATORIOS) {
      const parcial = { ...completa, [campo]: "" };
      expect(faltamNaFicha(parcial).length, `campo ${campo}`).toBe(1);
    }
  });

  it("ficha inexistente cobra todos", () => {
    expect(faltamNaFicha(null)).toHaveLength(CAMPOS_OBRIGATORIOS.length);
  });

  it("espaço em branco não conta como preenchido", () => {
    expect(faltamNaFicha({ ...completa, vertical: "   " })).toHaveLength(1);
  });

  it("data fora de AAAA-MM-DD é recusada aqui, e não pelo 422 do outro lado", () => {
    expect(faltamNaFicha({ ...completa, deadline: "30/09/2026" })).toHaveLength(1);
    expect(faltamNaFicha({ ...completa, proposal_validity_date: "dezembro" })).toHaveLength(1);
  });

  it("modo de orientação fora da lista do contrato é recusado", () => {
    expect(faltamNaFicha({ ...completa, ai_orientation_mode: "Neutro" as never })).toHaveLength(1);
    for (const modo of MODOS_DE_ORIENTACAO) {
      expect(faltamNaFicha({ ...completa, ai_orientation_mode: modo })).toEqual([]);
    }
  });
});

describe("normalizar o que a IA devolveu", () => {
  it("corta a hora de uma data ISO completa", () => {
    // Sem `new Date(...)`: "2026-09-30T00:00:00Z" formatado no fuso local voltaria dia 29.
    expect(normalizarFichaDaIa({ deadline: "2026-09-30T00:00:00.000Z" }).deadline).toBe(
      "2026-09-30",
    );
  });

  it("descarta data que não dá para normalizar, em vez de chutar", () => {
    expect(normalizarFichaDaIa({ deadline: "trinta de setembro" }).deadline).toBeUndefined();
    expect(normalizarFichaDaIa({ deadline: "30/09/2026" }).deadline).toBeUndefined();
  });

  it('trata a string "null" como campo vazio', () => {
    // A IA devolve isso com frequência quando o prompt pede `null` e ela responde em texto.
    expect(
      normalizarFichaDaIa({ procurement_modality: "null" }).procurement_modality,
    ).toBeUndefined();
    expect(normalizarFichaDaIa({ title: "  " }).title).toBeUndefined();
  });

  it("reconhece o idioma em português, inglês e espanhol", () => {
    expect(normalizarFichaDaIa({ output_language: "português" }).output_language).toBe(
      "Portuguese",
    );
    expect(normalizarFichaDaIa({ output_language: "Inglês" }).output_language).toBe("English");
    expect(normalizarFichaDaIa({ proposal_language: "espanhol" }).proposal_language).toBe(
      "Spanish",
    );
    expect(normalizarFichaDaIa({ output_language: "alemão" }).output_language).toBeUndefined();
  });

  it("aceita o modo de orientação em qualquer caixa, e só os do contrato", () => {
    expect(normalizarFichaDaIa({ ai_orientation_mode: "vendor-neutral" }).ai_orientation_mode).toBe(
      "Vendor-neutral",
    );
    expect(
      normalizarFichaDaIa({ ai_orientation_mode: "MANDATORY MANUFACTURER" }).ai_orientation_mode,
    ).toBe("Mandatory manufacturer");
    expect(
      normalizarFichaDaIa({ ai_orientation_mode: "marca obrigatória" }).ai_orientation_mode,
    ).toBeUndefined();
  });

  it("ignora tipo errado sem quebrar", () => {
    expect(normalizarFichaDaIa({ title: 42, deadline: null, vertical: ["a"] } as never)).toEqual(
      {},
    );
  });
});
