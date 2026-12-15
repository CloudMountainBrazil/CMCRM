import { describe, expect, it } from "vitest";
import {
  decidirMovimentoAoDespachar,
  ETAPA_AO_DESPACHAR,
} from "../../src/modules/opportunities/pipeline-routing.js";

/**
 * O movimento 1 do ciclo CMCRM<->PreSales (achado do dono, 24/09/2026, doc
 * `cmcrm-serve-o-pdf-da-proposta`, seção "OS TRES ITENS": "quando o usuario do CMCRM envia o
 * projeto pro presales, ele deveria ir para qualificacao"). Sentido SAÍDA — o CRM agindo sobre si
 * mesmo ao despachar —, ao contrário de `ETAPA_DO_EVENTO` (presales-inbound.service.ts), que
 * trata dos eventos que CHEGAM do PreSales.
 *
 * Este spec prova só o que é decidível sem banco: a CHAVE de destino e a função pura das três
 * guardas (`decidirMovimentoAoDespachar`). A busca da etapa corrente e de `resolverEtapaPorChave`
 * (reutilizada de `pipeline-routing.ts`) vive dentro da transação de `criarDemanda`, junto com o
 * resto do envelope — mesmo padrão do spec irmão, `presales-etapa-do-evento.spec.ts`.
 */
describe("decidirMovimentoAoDespachar — o movimento 1 do ciclo (despacho ao PreSales)", () => {
  it("mapeia para a etapa Qualificação", () => {
    expect(ETAPA_AO_DESPACHAR).toBe("qualificacao");
  });

  it("move quando a etapa alvo está à FRENTE da corrente", () => {
    // Novo Lead (order 1) -> Qualificação (order 2): avança.
    const destino = { stageId: "stage-qualificacao", stageOrder: 2 };
    expect(decidirMovimentoAoDespachar(1, destino)).toBe("stage-qualificacao");
  });

  it("NUNCA retrocede: oportunidade já em Diagnóstico ou Negociação não volta para Qualificação", () => {
    // Diagnóstico (order 3) despachando outra demanda: Qualificação (order 2) fica para trás.
    const destino = { stageId: "stage-qualificacao", stageOrder: 2 };
    expect(decidirMovimentoAoDespachar(3, destino)).toBeNull();

    // Mesma etapa (order igual): também não move — `>`, não `>=`.
    expect(decidirMovimentoAoDespachar(2, destino)).toBeNull();
  });

  it("etapa ausente em pipeline customizado não é erro: devolve null e o despacho segue", () => {
    // `resolverEtapaPorChave` devolve null quando o pipeline não tem a chave — o chamador não
    // trata isso como falha, só não move nada.
    expect(decidirMovimentoAoDespachar(1, null)).toBeNull();
  });
});
