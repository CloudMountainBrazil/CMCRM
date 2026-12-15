import { describe, expect, it } from "vitest";
import { ETAPA_DO_EVENTO } from "../../src/modules/presales-inbound/presales-inbound.service.js";

/**
 * Os dois itens do ciclo CMCRM<->PreSales sobre ETAPA e VALOR (achado do dono, 24/09/2026, doc
 * `cmcrm-serve-o-pdf-da-proposta`, seção "OS TRES ITENS"). Este spec prova só o que é decidível
 * sem banco: o MAPA evento→etapa, puro (`ETAPA_DO_EVENTO`), exportado só para este teste.
 *
 * O gatilho de NÃO-RETROCESSO (`destino.stageOrder > oportunidade.stageOrder`) e a SOBRESCRITA de
 * valor (via `ValueTrailService.registrarNaTransacao`) vivem inline dentro da MESMA transação de
 * `PresalesInboundService`, junto com casamento de empresa, idempotência e validação de evento —
 * não têm função pura própria. Extrair os dois exigiria mais de UMA alteração de código, fora do
 * escopo desta tarefa: fica registrado aqui, e não fingido com mock da transação inteira.
 */
describe("ETAPA_DO_EVENTO — o mapa evento→etapa do PreSales (mapeamento, caso 1)", () => {
  it("assigned e in_analysis apontam para Diagnóstico", () => {
    // Textual do próprio comentário do mapa, do dono: "quando o Prevendas no presales assume o
    // projeto, deveria ir pro diagnostico". NÃO é Qualificação — essa etapa nasce do envio do
    // CRM para o PreSales, ação do próprio CRM, fora deste mapa (comentário em
    // presales-inbound.service.ts).
    expect(ETAPA_DO_EVENTO.assigned).toBe("diagnostico");
    expect(ETAPA_DO_EVENTO.in_analysis).toBe("diagnostico");
  });

  it("proposal_ready e proposal_sent apontam para Proposta Enviada", () => {
    // "quando a proposta volta do presales, pressupoe que ja foi enviada para o cliente."
    expect(ETAPA_DO_EVENTO.proposal_ready).toBe("proposta-enviada");
    expect(ETAPA_DO_EVENTO.proposal_sent).toBe("proposta-enviada");
  });

  it("nenhum evento do PreSales mapeia para Qualificação", () => {
    // Qualificação é alcançada por outro caminho (o envio do CRM ao PreSales), nunca por um
    // evento VINDO do PreSales — se aparecesse aqui seria a regra errada aplicada ao lado errado.
    expect(Object.values(ETAPA_DO_EVENTO)).not.toContain("qualificacao");
  });
});
