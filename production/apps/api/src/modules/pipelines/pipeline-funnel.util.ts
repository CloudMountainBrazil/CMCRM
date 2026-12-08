import { somaNaMoedaBase, totaisPorMoeda } from "../shared/moeda.js";

export interface PipelineFunnelStageDto {
  key: string;
  label: string;
  count: number;
  /** Só a moeda de referência (BRL): nunca soma moedas diferentes. */
  value: number;
  /** CRM-FINAL4: o valor da etapa por moeda. */
  valueByCurrency: Record<string, number>;
}

interface PipelineFunnelStageDef {
  key: string;
  name: string;
  order: number;
  type: string;
}

interface PipelineFunnelOpportunityLike {
  stageKey: string;
  value: string | number;
  currency?: string | null;
}

/**
 * Funil de conversão do pipeline (doc 12 §3 Fase 9) — por estágio ATUAL, sem acumular
 * estágios posteriores. Corrigido (achado real do proprietário do produto, comparando o
 * gráfico com a aba Oportunidades): a primeira versão desta função era cumulativa ("quantas
 * oportunidades chegaram até este estágio ou além"), mas isso nunca bate com nenhuma outra
 * tela do produto — `OpportunitiesPage.tsx` (`kanbanColumns`, linha `cardsInStage =
 * filteredOpportunities.filter(o => o.stageId === stage.id)`) soma o valor de cada coluna do
 * Kanban só pelas oportunidades LITERALMENTE naquele estágio agora, mesmo critério que esta
 * função replica aqui. `perdida` continua fora do funil (é desvio lateral do pipeline, não
 * um estágio de avanço — o Kanban mostra uma coluna própria para ela, mas um funil de
 * conversão não) — única divergência deliberada frente ao Kanban, o resto bate 1:1.
 */
export function buildPipelineFunnel(
  opportunities: PipelineFunnelOpportunityLike[],
  stages: PipelineFunnelStageDef[],
): PipelineFunnelStageDto[] {
  const funnelStages = stages
    .filter((stage) => stage.type !== "perdida")
    .sort((a, b) => a.order - b.order);
  if (funnelStages.length === 0) return [];

  return funnelStages.map((stage) => {
    const inStage = opportunities.filter((o) => o.stageKey === stage.key);
    return {
      key: stage.key,
      label: stage.name,
      count: inStage.length,
      value: somaNaMoedaBase(inStage),
      valueByCurrency: totaisPorMoeda(inStage),
    };
  });
}
