import { describe, it, expect } from "vitest";
import { catalogoDeTarefasDeIa } from "../src/platform/catalogo-de-tarefas.js";

/**
 * Fase 4 de `docs/cdc/14`, item 1 — o CMCRM declara o próprio catálogo no heartbeat, em vez de
 * confiar na cópia de 6 entradas (duas com o nome errado) que o CMSaaS mantinha escrita à mão.
 *
 * A prova de presença vem primeiro de propósito: um catálogo com 6 entradas certas e 8 faltando
 * ainda seria "sem nome errado", e passaria num teste que só checasse ausência.
 */
describe("catalogoDeTarefasDeIa (o que o heartbeat declara ao CMSaaS)", () => {
  it("declara as 15 chaves reais — os 9 agentes mais as 6 sistema:*", () => {
    const chaves = catalogoDeTarefasDeIa().map((t) => t.key);
    // 15 desde a ADR 0015 (`sistema:enriquecimento-edital`, ordem do dono em 23/09/2026): antes
    // dela já eram 14, pela F2 do doc 16 (`sistema:ficha-presales`). O número é conferido de
    // propósito: o CMSaaS SUBSTITUI o catálogo dele por esta lista, então uma tarefa que deixe de
    // ser declarada some do painel de quem paga.
    expect(chaves).toHaveLength(15);
    expect(new Set(chaves).size).toBe(15); // nenhuma duplicada

    for (const agente of [
      "assistente-comercial",
      "comunicacao",
      "reunioes",
      "inteligencia-oportunidade",
      "qualidade-crm",
      "gestor-comercial",
      "inteligencia-conta",
      "analise-ia",
      "copiloto",
    ]) {
      expect(chaves).toContain(agente);
    }

    // As grafias CORRETAS — o que o CMSaaS mantinha erradas antes desta fase.
    expect(chaves).toContain("sistema:transcricao-reuniao");
    expect(chaves).toContain("sistema:briefing-reuniao");
    expect(chaves).toContain("sistema:ocr-cnpj");
    expect(chaves).toContain("sistema:embeddings-documento");
    expect(chaves).toContain("sistema:ficha-presales");
    expect(chaves).toContain("sistema:enriquecimento-edital");
    expect(chaves).not.toContain("sistema:transcricao");
    expect(chaves).not.toContain("sistema:briefing");
  });

  it("cada sistema:* carrega a capacidade real — nenhuma cabe em 'text'", () => {
    const porChave = new Map(catalogoDeTarefasDeIa().map((t) => [t.key, t]));
    expect(porChave.get("sistema:transcricao-reuniao")?.capability).toBe("audio");
    expect(porChave.get("sistema:embeddings-documento")?.capability).toBe("embedding");
    expect(porChave.get("sistema:ocr-cnpj")?.capability).toBe("vision");
    expect(porChave.get("sistema:briefing-reuniao")?.capability).toBe("text");
  });

  it("os 9 agentes são 'text' — nenhum deles fala áudio, vetor ou imagem diretamente", () => {
    const agentes = catalogoDeTarefasDeIa().filter((t) => !t.key.startsWith("sistema:"));
    expect(agentes).toHaveLength(9);
    expect(agentes.every((a) => a.capability === "text")).toBe(true);
  });

  it("nenhuma tarefa depende de add-on — o CMCRM não vende poc nem pricing", () => {
    expect(catalogoDeTarefasDeIa().every((t) => !t.requires_module)).toBe(true);
  });
});
