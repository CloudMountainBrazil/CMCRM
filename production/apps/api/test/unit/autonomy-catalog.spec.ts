import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACTION_TYPE_AUDIT,
  ELIGIBLE_ACTION_TYPES,
  PROMOTION_THRESHOLD,
  isEligibleForPromotion,
  rejectionUpperBound,
  type ActionTypeAudit,
} from "../../src/modules/ai-autonomy/autonomy-catalog.js";

/**
 * Fase 0 do doc 20 — o catálogo de elegibilidade é uma AFIRMAÇÃO sobre outro arquivo ("o
 * desfazer reverte de fato"), e afirmação sobre código alheio apodrece em silêncio. Estes
 * testes prendem as pontas: o que o dispatcher executa e o que o desfazer sabe reverter.
 *
 * Fase 1 do doc 20 acrescenta a terceira ponta, que só passou a existir quando a ação ganhou
 * um segundo caminho: o que o executor AUTOMÁTICO aceita. Um `actionType` elegível que o
 * caminho automático não sabe executar produz a pior incoerência possível para o dono — ele
 * liga a promoção na tela, e nada acontece, sem erro nenhum.
 */

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

describe("catálogo de elegibilidade x código real", () => {
  it("cobre exatamente os actionType que o dispatcher executa", () => {
    // Fase 1 do doc 20: o dispatcher saiu do listener para o executor compartilhado, porque a
    // mesma ação passou a ter dois caminhos (aprovação e automático) e o produto tem UM
    // executor por ação.
    const executor = readSource(
      "../../src/modules/ai-action-execution/ai-action-executor.service.ts",
    );
    const switchIndex = executor.indexOf("switch (actionType)");
    expect(switchIndex, "o dispatcher precisa existir no executor").toBeGreaterThan(-1);
    // Só o `switch (actionType)` do dispatcher: os `case` de string logo depois dele.
    const dispatcher = executor.slice(switchIndex);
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

  /**
   * CMCRM-009 (QA F4, reteste R4, 10/11/2026) — quinta rodada do mesmo defeito, e a ÚNICA das
   * cinco em que o teste já existia e mesmo assim deixou passar: a rodada 3 escreveu
   * `IDENTIFIER_PATTERN` cobrindo só identificador com `_` ou `.` entre letras minúsculas
   * (`loser_snapshot`, `opportunities.risks`) — nunca testou camelCase. `undoReason` de
   * `sync_meeting_to_crm` dizia "é um actionType COMPOSTO"; `actionType` é exatamente a forma
   * que o padrão antigo não reconhecia (letra minúscula seguida de maiúscula, sem `_`/`.`).
   * Achado real desta rodada, não hipotético — é por isso que o padrão abaixo ganhou um
   * segundo regime (`CAMEL_CASE_PATTERN`), e não só mais uma palavra na lista de proibidas.
   *
   * `label`/`undoReason` são o texto que `AutonomyMeasurement.tsx` mostra direto na tela de
   * Autonomia (e que `AiAutonomyService` reaproveita nos `blockers` e no erro 403 de
   * `decide()`) — um identificador técnico cru aí é o MESMO defeito da Trilha de auditoria, só
   * que dentro de uma frase em vez de uma tabela. Este teste varre a FONTE (o texto declarado
   * aqui) e não uma lista fixa, então uma entrada nova com identificador cru falha citando a
   * frase, antes de chegar à tela.
   */
  it("label e undoReason não expõem identificador técnico cru, snake_case ou camelCase (CMCRM-009, 5ª rodada)", () => {
    const SNAKE_OR_DOTTED_PATTERN = /\b[a-z][a-z0-9]*(?:[._][a-z0-9]+)+\b/g;
    const CAMEL_CASE_PATTERN = /\b[a-z]+[A-Z][a-zA-Z0-9]*\b/g;
    for (const entry of ACTION_TYPE_AUDIT) {
      for (const field of ["label", "undoReason"] as const) {
        const text = entry[field];
        const found = [
          ...[...text.matchAll(SNAKE_OR_DOTTED_PATTERN)].map((match) => match[0]),
          ...[...text.matchAll(CAMEL_CASE_PATTERN)].map((match) => match[0]),
        ];
        expect(found, `${entry.actionType}.${field}: ${JSON.stringify(found)}`).toEqual([]);
      }
    }
  });

  it("nenhum actionType bloqueado pela D02 aparece como elegível", () => {
    for (const entry of ACTION_TYPE_AUDIT) {
      if (entry.blockedByD02) expect(isEligibleForPromotion(entry)).toBe(false);
    }
    expect(ELIGIBLE_ACTION_TYPES).not.toContain("draft_communication_reply");
  });

  it("'reverte_com_lacuna' não é elegível — é a distinção que o programa existe para não perder", () => {
    // A Fase 1 fechou as duas lacunas que existiam (`update_lead_field` e o merge de contato de
    // `draft_communication_reply`), então hoje este conjunto está VAZIO — e é por isso que a
    // asserção não pode ser "existe pelo menos um". A regra é testada com um caso sintético,
    // que a prende mesmo quando nenhum `actionType` real a exercita: é a regra que precisa
    // sobreviver, não a existência de uma lacuna.
    const sintetico: ActionTypeAudit = {
      actionType: "create_task",
      label: "sintético",
      agentKeys: [],
      entityTables: ["tasks"],
      undoVerdict: "reverte_com_lacuna",
      undoBranch: "n/a",
      undoReason: "caso sintético do teste",
      blockedByD02: false,
    };
    expect(isEligibleForPromotion(sintetico)).toBe(false);

    for (const entry of ACTION_TYPE_AUDIT) {
      if (entry.undoVerdict === "reverte_com_lacuna") {
        expect(isEligibleForPromotion(entry)).toBe(false);
      }
    }
  });

  it("todo actionType elegível tem executor automático — e o contrário também (doc 20 Fase 1)", () => {
    const contrato = readSource("../../src/modules/ai-autonomy/automatic-action.service.ts");
    const bloco = contrato.slice(
      contrato.indexOf("const SUPPORTED_ACTION_TYPES"),
      contrato.indexOf("export interface AutomaticActionResult"),
    );
    const suportados = new Set([...bloco.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]));

    // Elegível sem executor: o dono promove na tela e nada acontece.
    expect([...ELIGIBLE_ACTION_TYPES].filter((item) => !suportados.has(item))).toEqual([]);
    // Executor sem elegibilidade: uma ação executaria sem que o desfazer a cubra (D05).
    expect(
      [...suportados].filter((item) => !ELIGIBLE_ACTION_TYPES.includes(item as never)),
    ).toEqual([]);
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
