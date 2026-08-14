import type { TargetDirection } from "db";

/**
 * Catálogo de métricas de meta (doc 14 §2 Fase 5 escopo 4, decisão D22).
 *
 * Até a Fase 5, meta era só dinheiro: `sales_targets.amount` + `currency`. O §2 pede quatro
 * grupos — resultado, atividade (leading), pipeline e qualidade — e chama pelo nome duas
 * métricas em que **menor é melhor**: ciclo de venda e tempo de resposta.
 *
 * Três propriedades de cada métrica não são decoração:
 *
 * - `direction` **não é configurável por meta**. Se o usuário pudesse dizer que "ciclo de venda"
 *   é maior-melhor, a apuração passaria a comemorar um funil que travou. A direção é uma
 *   propriedade da métrica, não da meta.
 * - `additive` diz se a cascata pode somar. Receita de três vendedores soma; taxa de vitória de
 *   três vendedores **não** — a média das taxas não é a taxa do time. Métrica não somável ainda
 *   cascateia (cada filho tem seu alvo), mas a tela não mostra "quanto falta alocar", porque a
 *   conta não existe.
 * - `measurable` é honestidade sobre dado: só entra no catálogo métrica que o CRM sabe apurar
 *   hoje, com a fonte declarada em `sourceNote`. Oferecer meta que ninguém consegue apurar é a
 *   mesma classe de problema que o §4.3 registra em vários itens (configuração sem efeito).
 */
export type MetricGroup = "resultado" | "atividade" | "pipeline" | "qualidade";
export type MetricUnit = "BRL" | "count" | "percent" | "days" | "hours";

export interface MetricDefinition {
  key: string;
  label: string;
  group: MetricGroup;
  unit: MetricUnit;
  direction: TargetDirection;
  additive: boolean;
  /** De onde sai o número apurado — aparece na tela, para a meta nunca ser um número sem origem. */
  sourceNote: string;
}

export const METRIC_GROUP_LABEL: Record<MetricGroup, string> = {
  resultado: "Resultado",
  atividade: "Atividade (leading)",
  pipeline: "Pipeline",
  qualidade: "Qualidade",
};

export const METRIC_CATALOG: MetricDefinition[] = [
  // --- resultado ---------------------------------------------------------------------------
  {
    key: "receita_ganha",
    label: "Receita ganha",
    group: "resultado",
    unit: "BRL",
    direction: "maior_melhor",
    additive: true,
    sourceNote: "Soma do valor das oportunidades que entraram em etapa ganha dentro do período.",
  },
  {
    key: "negocios_ganhos",
    label: "Negócios ganhos",
    group: "resultado",
    unit: "count",
    direction: "maior_melhor",
    additive: true,
    sourceNote: "Quantidade de oportunidades fechadas como ganhas dentro do período.",
  },
  {
    key: "ticket_medio",
    label: "Ticket médio",
    group: "resultado",
    unit: "BRL",
    direction: "maior_melhor",
    additive: false,
    sourceNote: "Receita ganha dividida pelo número de negócios ganhos no período.",
  },
  // --- atividade (leading) -------------------------------------------------------------------
  {
    key: "reunioes_realizadas",
    label: "Reuniões realizadas",
    group: "atividade",
    unit: "count",
    direction: "maior_melhor",
    additive: true,
    sourceNote: "Reuniões com data dentro do período, contadas por quem as criou.",
  },
  {
    key: "tarefas_concluidas",
    label: "Tarefas concluídas",
    group: "atividade",
    unit: "count",
    direction: "maior_melhor",
    additive: true,
    sourceNote: "Tarefas com conclusão registrada dentro do período, por responsável.",
  },
  {
    key: "comunicacoes_tratadas",
    label: "Comunicações tratadas",
    group: "atividade",
    unit: "count",
    direction: "maior_melhor",
    additive: true,
    sourceNote: "Conversas atribuídas ao vendedor criadas dentro do período.",
  },
  {
    key: "oportunidades_criadas",
    label: "Oportunidades criadas",
    group: "atividade",
    unit: "count",
    direction: "maior_melhor",
    additive: true,
    sourceNote: "Oportunidades cujo cadastro caiu dentro do período, por responsável.",
  },
  // --- pipeline -------------------------------------------------------------------------------
  {
    key: "pipeline_aberto",
    label: "Pipeline aberto",
    group: "pipeline",
    unit: "BRL",
    direction: "maior_melhor",
    additive: true,
    sourceNote:
      "Soma do valor das oportunidades abertas HOJE do escopo — é uma foto do agora, não um acumulado do período.",
  },
  {
    key: "forecast_ponderado",
    label: "Forecast ponderado",
    group: "pipeline",
    unit: "BRL",
    direction: "maior_melhor",
    additive: true,
    sourceNote: "Soma de valor × probabilidade das oportunidades abertas do escopo, hoje.",
  },
  {
    key: "cobertura_pipeline",
    label: "Cobertura de pipeline",
    group: "pipeline",
    unit: "percent",
    direction: "maior_melhor",
    additive: false,
    sourceNote:
      "Pipeline aberto dividido pela meta de receita do mesmo escopo e período (exige uma meta de receita ganha para comparar).",
  },
  // --- qualidade ------------------------------------------------------------------------------
  {
    key: "taxa_vitoria",
    label: "Taxa de vitória",
    group: "qualidade",
    unit: "percent",
    direction: "maior_melhor",
    additive: false,
    sourceNote: "Ganhas ÷ (ganhas + perdidas) fechadas dentro do período.",
  },
  {
    key: "ciclo_venda_dias",
    label: "Ciclo de venda",
    group: "qualidade",
    unit: "days",
    direction: "menor_melhor",
    additive: false,
    sourceNote:
      "Média de dias entre a criação e o fechamento das oportunidades GANHAS no período. Menor é melhor.",
  },
  {
    key: "tempo_resposta_horas",
    label: "Tempo de primeira resposta",
    group: "qualidade",
    unit: "hours",
    direction: "menor_melhor",
    additive: false,
    sourceNote:
      "Média de horas entre a mensagem recebida e a primeira resposta enviada na mesma conversa, dentro do período. Menor é melhor.",
  },
  {
    key: "oportunidades_sem_proxima_acao",
    label: "Oportunidades sem próxima ação",
    group: "qualidade",
    unit: "count",
    direction: "menor_melhor",
    additive: true,
    sourceNote:
      "Oportunidades abertas HOJE sem próxima ação definida, no escopo. Foto do agora. Menor é melhor.",
  },
];

export const METRIC_KEYS = METRIC_CATALOG.map((m) => m.key);

export function findMetric(key: string): MetricDefinition | undefined {
  return METRIC_CATALOG.find((m) => m.key === key);
}

/**
 * Atingimento normalizado em 0..n, **respeitando a direção**: numa métrica "menor é melhor",
 * bater a meta é ficar ABAIXO dela, então a razão se inverte (meta 30 dias, real 20 dias = 150%).
 * Sem isso, "150%" num ciclo de venda que dobrou seria lido como sucesso — a armadilha que o
 * §2 da Fase 5 aponta pelo nome.
 */
export function attainmentRatio(
  direction: TargetDirection,
  target: number,
  actual: number,
): number | null {
  if (!Number.isFinite(target) || !Number.isFinite(actual)) return null;
  if (direction === "maior_melhor") {
    if (target <= 0) return null;
    return actual / target;
  }
  if (actual <= 0) return target > 0 ? null : 1;
  if (target <= 0) return null;
  return target / actual;
}
