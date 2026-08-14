import { describe, expect, it } from "vitest";
import {
  composeReadaiActionItems,
  composeReadaiBriefingSummary,
} from "../../src/modules/integrations/readai/compose-readai-briefing.js";

/**
 * Fase 7 do doc 14 — decisão registrada: em vez de uma tool nova para o agente `reunioes` ler
 * participantes/tópicos brutos do Read.ai, eles entram como texto legível DENTRO de
 * `briefing_summary` (mesmo campo que `list_recent_meetings` já devolve ao agente). Este teste
 * prova que o texto composto realmente contém os nomes/papéis dos participantes e os tópicos
 * marcados como objeção — é o que faz o prompt existente do agente conseguir extraí-los sem
 * nenhuma mudança em `agent-runtime.ts`/`agent-catalog.ts`.
 */
describe("composeReadaiBriefingSummary", () => {
  it("inclui participantes com cargo/e-mail e tópicos marcados como objeção", () => {
    const text = composeReadaiBriefingSummary(
      "Reunião de descoberta com o cliente.",
      [{ name: "Maria Silva", role: "Decisora", email: "maria@cliente.com" }],
      [
        { label: "Preço acima do orçamento", isObjection: true },
        { label: "Cronograma", isObjection: false },
      ],
    );
    expect(text).toContain("Reunião de descoberta com o cliente.");
    expect(text).toContain("Maria Silva");
    expect(text).toContain("Decisora");
    expect(text).toContain("Preço acima do orçamento");
    expect(text).not.toContain("Cronograma");
  });

  it("sem summary/participantes/objeções reais devolve null (nunca inventa texto)", () => {
    expect(composeReadaiBriefingSummary(null, [], [])).toBeNull();
  });

  it("participantes sem tópicos de objeção ainda produz texto (só a lista de participantes)", () => {
    const text = composeReadaiBriefingSummary(null, [{ name: "João" }], []);
    expect(text).toContain("João");
  });
});

describe("composeReadaiActionItems", () => {
  it("mapeia text+assignee real para string legível", () => {
    expect(
      composeReadaiActionItems([{ text: "Enviar proposta", assignee: "vendedor@empresa.com" }]),
    ).toEqual(["Enviar proposta (vendedor@empresa.com)"]);
  });

  it("lista vazia devolve null, não array vazio (mesma convenção de `briefing_action_items` nulo)", () => {
    expect(composeReadaiActionItems([])).toBeNull();
  });
});
