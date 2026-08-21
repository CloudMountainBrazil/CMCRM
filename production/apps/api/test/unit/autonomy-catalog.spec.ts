import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACTION_TYPE_AUDIT,
  ELIGIBLE_ACTION_TYPES,
  PROMOTION_THRESHOLD,
  isEligibleForPromotion,
  rejectionUpperBound,
} from "../../src/modules/ai-autonomy/autonomy-catalog.js";

/**
 * Fase 0 do doc 20 — o catálogo de elegibilidade é uma AFIRMAÇÃO sobre outro arquivo ("o
 * desfazer reverte de fato"), e afirmação sobre código alheio apodrece em silêncio. Estes
 * testes prendem as duas pontas: o que o dispatcher executa e o que o desfazer sabe reverter.
 */

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

describe("catálogo de elegibilidade x código real", () => {
  it("cobre exatamente os actionType que o dispatcher do listener executa", () => {
    const listener = readSource("../../src/modules/ai-agents/ai-approval-decision.listener.ts");
    // Só o `switch (actionType)` do dispatcher: os `case` de string logo depois dele.
    const dispatcher = listener.slice(listener.indexOf("switch (actionType)"));
    const executed = new Set(
      [...dispatcher.matchAll(/case "([a-z_]+)":/g)].map((match) => match[1]),
    );
    expect(executed.size).toBeGreaterThan(0);

    const audited = new Set(ACTION_TYPE_AUDIT.map((entry) => entry.actionType));
    // Um actionType novo no dispatcher sem entrada na auditoria significaria que a tela de
    // Autonomia mostraria o produto como mais coberto do que ele é.
    expect([...executed].filter((item) => !audited.has(item))).toEqual([]);
    // E o contrário: uma entrada auditada que o dispatcher já não executa vira ruído na tela.
    expect([...audited].filter((item) => !executed.has(item))).toEqual([]);
  });

  it("as entityTables declaradas existem como ramo real no desfazer", () => {
    const undoService = readSource("../../src/modules/ai-actions/ai-actions.service.ts");
    const branches = new Set(
      [...undoService.matchAll(/case "([a-z_]+)":/g)].map((match) => match[1]),
    );
    for (const entry of ACTION_TYPE_AUDIT) {
      for (const table of entry.entityTables) {
        expect(branches.has(table), `${entry.actionType} → ${table}`).toBe(true);
      }
    }
  });

  it("nenhum actionType bloqueado pela D02 aparece como elegível", () => {
    for (const entry of ACTION_TYPE_AUDIT) {
      if (entry.blockedByD02) expect(isEligibleForPromotion(entry)).toBe(false);
    }
    expect(ELIGIBLE_ACTION_TYPES).not.toContain("draft_communication_reply");
  });

  it("'reverte_com_lacuna' não é elegível — é a distinção que a fase existe para não perder", () => {
    const withGap = ACTION_TYPE_AUDIT.filter((entry) => entry.undoVerdict === "reverte_com_lacuna");
    expect(withGap.length).toBeGreaterThan(0);
    for (const entry of withGap) expect(isEligibleForPromotion(entry)).toBe(false);
  });
});

describe("o limiar, e a incerteza que ele carrega", () => {
  it("a regra dos três é o que separa 'aceito 3 de 3' de 'aceito 47 de 48'", () => {
    // Com 3 decisões e nenhuma rejeição, a rejeição real pode ser qualquer coisa até 100%.
    expect(rejectionUpperBound(3)).toBeCloseTo(1, 5);
    // Com o limiar escolhido, ela cai para 10%.
    expect(rejectionUpperBound(PROMOTION_THRESHOLD.minHumanDecisions)).toBeCloseTo(0.1, 5);
    // E com 60 chegaria aos 5% que sustentariam os 95% com folga total — o número descartado
    // por prazo, com o motivo escrito em `autonomy-catalog.ts`.
    expect(rejectionUpperBound(60)).toBeCloseTo(0.05, 5);
    expect(rejectionUpperBound(0)).toBeNull();
  });

  it("o limiar exige mais de uma pessoa e uma janela de tempo declarada", () => {
    expect(PROMOTION_THRESHOLD.minDistinctDeciders).toBeGreaterThanOrEqual(2);
    expect(PROMOTION_THRESHOLD.minAcceptanceRate).toBeCloseTo(0.95, 5);
    expect(PROMOTION_THRESHOLD.windowDays).toBeGreaterThan(0);
  });
});
