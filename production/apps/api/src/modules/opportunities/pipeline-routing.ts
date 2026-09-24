import { BadRequestException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database, DealType } from "db";

/**
 * A rota de destino de uma oportunidade nova: qual pipeline e qual primeira etapa.
 *
 * Vive fora de `OpportunitiesService` desde a F6 do doc 16 porque passou a ter DOIS chamadores com
 * regimes de autenticação diferentes: a criação pela tela, que tem uma pessoa autenticada, e a
 * porta de máquina do PreSales (`POST /opportunities` do caminho secundário), que não tem — e o
 * método do serviço exige `viewerEmail` para resolver o ator, que ali não existe (D34). Duplicar a
 * regra daria duas respostas para "onde a oportunidade nasce" no mesmo produto, e a primeira
 * divergência entre elas seria invisível: as duas telas mostrariam uma etapa, e seriam etapas
 * diferentes.
 *
 * A regra em si não mudou nesta extração.
 */
export async function resolverPipelineEEtapa(
  trx: Transaction<Database>,
  dealType: DealType,
): Promise<{ pipelineId: string; stageId: string; routedByDealType: boolean }> {
  const byDealType = await trx
    .selectFrom("pipelines")
    .select("id")
    .where("deal_type", "=", dealType)
    .executeTakeFirst();
  const pipeline =
    byDealType ??
    (await trx
      .selectFrom("pipelines")
      .select("id")
      .where("is_default", "=", true)
      .executeTakeFirst());
  if (!pipeline)
    throw new BadRequestException("organização sem pipeline default — contate o administrador");
  // Fase 22 (doc 12): primeira etapa ATIVA em ordem, não necessariamente stage_order=1 —
  // uma etapa inicial desativada ("ativar/desativar etapa") não pode mais receber oportunidade nova.
  const stage = await trx
    .selectFrom("stages")
    .select("id")
    .where("pipeline_id", "=", pipeline.id)
    .where("is_active", "=", true)
    .orderBy("stage_order", "asc")
    .executeTakeFirst();
  if (!stage)
    throw new BadRequestException("pipeline de destino sem etapa ativa — contate o administrador");
  return {
    pipelineId: pipeline.id,
    stageId: stage.id,
    routedByDealType: byDealType !== undefined,
  };
}

/**
 * A etapa de uma CHAVE conhecida, dentro do MESMO pipeline da oportunidade — nunca troca de
 * pipeline, só de etapa. Usada pelos eventos do PreSales (cdc16) para mover a oportunidade ao
 * longo do funil sem reabrir a decisão de QUAL pipeline ela segue.
 *
 * Etapa não encontrada (pipeline customizado sem essa chave, ou desativada) devolve `null`: o
 * chamador decide o que fazer, e o padrão seguro é não mover nada em vez de adivinhar uma etapa.
 */
export async function resolverEtapaPorChave(
  trx: Transaction<Database>,
  pipelineId: string,
  key: string,
): Promise<{ stageId: string; stageOrder: number } | null> {
  const etapa = await trx
    .selectFrom("stages")
    .select(["id", "stage_order as order"])
    .where("pipeline_id", "=", pipelineId)
    .where("key", "=", key)
    .where("is_active", "=", true)
    .executeTakeFirst();
  return etapa ? { stageId: etapa.id, stageOrder: etapa.order } : null;
}

/**
 * A chave da etapa de destino quando o CRM DESPACHA o projeto para o PreSales — sentido oposto
 * ao de `ETAPA_DO_EVENTO` (presales-inbound.service.ts), que trata dos eventos que CHEGAM de lá.
 * Textual do dono (24/09/2026, doc `cmcrm-serve-o-pdf-da-proposta`): "quando o usuario do CMCRM
 * envia o projeto pro presales, ele deveria ir para qualificacao".
 */
export const ETAPA_AO_DESPACHAR = "qualificacao";

/**
 * Decide se o despacho deve mover a oportunidade para a etapa de destino, com as MESMAS três
 * guardas do sentido inverso (`presales-inbound.service.ts`):
 *
 * 1. Nunca RETROCEDE — só move se `destino.stageOrder` estiver À FRENTE da etapa corrente.
 * 2. Nunca troca de pipeline — `destino` já vem resolvido DENTRO do pipeline da oportunidade
 *    (é o que `resolverEtapaPorChave` garante, filtrando por `pipeline_id`).
 * 3. Etapa ausente (pipeline customizado sem a chave) não é erro — `destino` chega `null` e a
 *    função devolve `null`: o chamador segue sem mover, e o despacho continua normalmente.
 *
 * Função pura, sem banco — extraída assim de propósito para poder ser testada sem transação.
 */
export function decidirMovimentoAoDespachar(
  stageOrderAtual: number,
  destino: { stageId: string; stageOrder: number } | null,
): string | null {
  if (!destino) return null;
  if (destino.stageOrder <= stageOrderAtual) return null;
  return destino.stageId;
}
