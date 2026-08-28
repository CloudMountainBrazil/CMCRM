import { describe, expect, it } from "vitest";
import {
  chaveDaAtualizacao,
  retratoDaOportunidade,
} from "../../src/modules/presales/presales-lifecycle.js";
import {
  EVENTOS,
  MARCOS_FORTES,
  MARCO_POR_PADRAO,
  TRANSICAO,
  avaliarOrdem,
} from "../../src/modules/presales-inbound/inbound-contract.js";

/**
 * F7 do doc 16 — o que o CRM manda ao PreSales quando a oportunidade muda, e o `cancellation_ack`
 * que ele passa a receber de verdade.
 *
 * O `cancellation_ack` está no enum, no mapa de marcos e na lista de MARCOS FORTES desde a F3, e
 * nunca tinha sido emitido por ninguém — a mesma história do `sla_breached` da F5. Estes casos
 * afirmam a via de ENTRADA dele antes de a prova por HTTP exercitá-la, porque é o único marco
 * forte que CANCELA alguma coisa: um mapeamento errado aqui faria um cancelamento parecer uma
 * atividade e sumir da timeline do vendedor.
 */
describe("cdc16 F7: o retrato que viaja no PATCH (D27)", () => {
  const oportunidade = {
    id: "opp-1",
    name: "Pregão 12/2026",
    dealType: "nova-venda",
    stageName: "Proposta",
    value: "250000.00",
    currency: "BRL",
    probability: 60,
    expectedCloseDate: "2026-11-30T00:00:00.000Z",
    risks: ["prazo curto"],
    origin: "inbound",
  };

  it("usa os nomes do CONTRATO, e não os das colunas", () => {
    const r = retratoDaOportunidade(oportunidade);
    expect(r.crm_opportunity_id).toBe("opp-1");
    expect(r.deal_type).toBe("nova-venda");
    expect(r.stage).toBe("Proposta");
    expect(r.expected_close_date).toBe("2026-11-30");
  });

  it("o valor viaja como NÚMERO — o Postgres devolve numeric como texto", () => {
    // Sem o `Number()`, o outro lado receberia "250000.00" onde o schema declara `number`, e o
    // 422 do contrato viria com razão.
    expect(retratoDaOportunidade(oportunidade).value).toBe(250000);
  });

  it("campo ausente NÃO viaja: ausência significa 'não mudou', nunca 'apagar'", () => {
    const r = retratoDaOportunidade({
      ...oportunidade,
      dealType: null,
      stageName: null,
      value: null,
      probability: null,
      expectedCloseDate: null,
      risks: null,
      origin: null,
    });
    for (const campo of [
      "deal_type",
      "stage",
      "value",
      "probability",
      "expected_close_date",
      "risks",
      "origin",
    ]) {
      expect(campo in r).toBe(false);
    }
    // O que sempre viaja é o que identifica e o que o contrato exige.
    expect(r.crm_opportunity_id).toBe("opp-1");
    expect(r.name).toBe("Pregão 12/2026");
    expect(r.currency).toBe("BRL");
  });

  it("a MARGEM não viaja no PATCH, e a ausência é decisão", () => {
    // O CRM não guarda margem (§8 item 6 do plano): ela veio uma vez pelo formulário de envio e
    // vive só no envelope congelado. Inventá-la aqui seria pior do que omiti-la.
    expect("margin_percent" in retratoDaOportunidade(oportunidade)).toBe(false);
  });

  it("a chave de idempotência é estável por (demanda, instante do fato)", () => {
    const quando = new Date("2026-08-28T12:00:00.000Z");
    expect(chaveDaAtualizacao("dem-1", quando)).toBe(chaveDaAtualizacao("dem-1", quando));
    expect(chaveDaAtualizacao("dem-1", quando)).not.toBe(chaveDaAtualizacao("dem-2", quando));
    expect(chaveDaAtualizacao("dem-1", quando)).not.toBe(
      chaveDaAtualizacao("dem-1", new Date("2026-08-28T12:00:01.000Z")),
    );
  });
});

describe("cdc16 F7: o cancellation_ack, emitido pela primeira vez", () => {
  it("continua sendo marco FORTE — é o terceiro do §2.8", () => {
    expect([...MARCOS_FORTES].sort()).toEqual(["cancellation_ack", "proposal_ready", "returned"]);
  });

  it("é marco por padrão, e leva a demanda a `cancelled`", () => {
    expect(EVENTOS).toContain("cancellation_ack");
    expect(MARCO_POR_PADRAO.cancellation_ack).toBe(true);
    expect(TRANSICAO.cancellation_ack).toBe("cancelled");
  });

  it("cancela a partir dos TRÊS estados de onde o cancelamento pode partir", () => {
    // É o desenho da F7 do outro lado: `queued` cancela na hora; `assigned` e `in_analysis`
    // viram pedido, e o ack chega quando quem assumiu encerra.
    for (const origem of ["queued", "assigned", "in_analysis"] as const) {
      expect(avaliarOrdem(origem, "cancellation_ack")).toBe("aplicar");
    }
  });

  it("e NÃO retrocede um ciclo já terminal", () => {
    // Evento antigo entra na timeline e não desfaz uma conclusão — a regra que a F3 escreveu.
    for (const origem of ["completed", "returned", "cancelled"] as const) {
      expect(avaliarOrdem(origem, "cancellation_ack")).not.toBe("aplicar");
    }
  });
});
