import { somaNaMoedaBase, totaisPorMoeda } from "../shared/moeda.js";

export interface PipelineFunnelStageDto {
  stageId: string;
  key: string;
  label: string;
  count: number;
  /** Só a moeda de referência (BRL): nunca soma moedas diferentes. */
  value: number;
  /** CRM-FINAL4: o valor da etapa por moeda. */
  valueByCurrency: Record<string, number>;
}

interface PipelineFunnelStageDef {
  id: string;
  key: string;
  name: string;
  order: number;
  type: string;
}

interface PipelineFunnelOpportunityLike {
  stageId: string;
  value: string | number;
  currency?: string | null;
}

/**
 * Funil por etapa (R4-3-010): a etapa ATUAL de cada negócio, a mesma seleção da coluna do quadro,
 * casada pelo id (funis diferentes repetem a chave da etapa). Sem a etapa de perda. Não é taxa de
 * conversão: é o tamanho de cada etapa. Quem chama já recorta por permissão e situação.
 */
export function buildPipelineFunnel(
  opportunities: PipelineFunnelOpportunityLike[],
  stages: PipelineFunnelStageDef[],
): PipelineFunnelStageDto[] {
  return stages
    .filter((stage) => stage.type !== "perdida")
    .sort((a, b) => a.order - b.order)
    .map((stage) => {
      const inStage = opportunities.filter((o) => o.stageId === stage.id);
      return {
        stageId: stage.id,
        key: stage.key,
        label: stage.name,
        count: inStage.length,
        value: somaNaMoedaBase(inStage),
        valueByCurrency: totaisPorMoeda(inStage),
      };
    });
}
