/**
 * Galeria de análises prontas (doc 14 §2 Fase 6, escopo 3 / D24).
 *
 * ⚠ **Catálogo de código, não tabela.** Cada cartão é um pedido em linguagem natural que o
 * agente `analise-ia` sabe responder com as ferramentas que ele TEM — por isso o catálogo mora
 * ao lado do agente e muda junto com ele. Uma tabela editável convidaria a criar cartões que
 * prometem respostas sem ferramenta por trás, que é exatamente o que o §2 manda evitar ("a
 * galeria promete o que não entrega").
 *
 * `requiredTools` não é decoração: o teste unitário desta fase confere, item a item, que toda
 * ferramenta citada existe no catálogo do agente. Um cartão novo sem ferramenta quebra o CI.
 */
export interface GalleryAnalysis {
  key: string;
  title: string;
  description: string;
  group: "funil" | "desempenho" | "qualidade" | "carteira";
  prompt: string;
  requiredTools: string[];
}

export const ANALYSIS_GALLERY: GalleryAnalysis[] = [
  {
    key: "gargalos_funil",
    title: "Onde o funil trava",
    description: "Tempo médio real por etapa, conversão etapa a etapa e negócios parados.",
    group: "funil",
    prompt:
      "Analise os gargalos do funil: tempo médio real por etapa, conversão entre etapas e onde estão os negócios parados. Diga qual etapa merece atenção primeiro e por quê. Se a amostra for pequena, diga isso explicitamente.",
    requiredTools: ["query_stage_bottlenecks"],
  },
  {
    key: "previsao_fechamento",
    title: "Previsão de fechamento",
    description: "Valor bruto e ponderado por mês, e o que está sem probabilidade ou sem data.",
    group: "funil",
    prompt:
      "Monte a previsão de fechamento dos próximos meses: valor bruto e ponderado pela probabilidade, quantas oportunidades estão sem probabilidade e sem data prevista, e o risco disso para a previsão.",
    requiredTools: ["query_pipeline_forecast"],
  },
  {
    key: "higiene_funil",
    title: "Higiene do funil",
    description: "O que está sem próxima ação, sem responsável, sem data ou parado.",
    group: "qualidade",
    prompt:
      "Avalie a higiene do funil: quantas oportunidades abertas estão sem próxima ação, sem responsável, sem data de fechamento e paradas há mais de 21 dias. Aponte o que corrigir primeiro e o impacto de não corrigir.",
    requiredTools: ["query_pipeline_hygiene"],
  },
  {
    key: "win_rate_trimestre",
    title: "Taxa de ganho por trimestre",
    description: "Evolução da taxa de ganho ao longo do ano corrente.",
    group: "desempenho",
    prompt:
      "Mostre a evolução da taxa de ganho por trimestre no ano corrente, com um gráfico de linha, e explique a tendência.",
    requiredTools: ["query_win_rate_series"],
  },
  {
    key: "comparativo_anual",
    title: "Este ano contra o ano passado",
    description: "Comparação real da taxa de ganho entre o ano corrente e o anterior.",
    group: "desempenho",
    prompt:
      "Compare a taxa de ganho do ano corrente com a do ano anterior, mês a mês, e diga o que mudou de fato entre os dois períodos.",
    requiredTools: ["query_win_rate_series"],
  },
  {
    key: "origem_de_leads",
    title: "Origens que dão resultado",
    description: "Conversão e receita ganha por origem de lead.",
    group: "desempenho",
    prompt:
      "Analise o desempenho por origem de lead: taxa de conversão e receita ganha de cada origem. Recomende onde concentrar esforço.",
    requiredTools: ["query_lead_origin_performance"],
  },
  {
    key: "atividade_por_vendedor",
    title: "Atividade por vendedor",
    description: "Reuniões, tarefas concluídas e comunicações no mês corrente.",
    group: "desempenho",
    prompt:
      "Compare a atividade real dos vendedores no mês corrente (reuniões, tarefas concluídas e comunicações) e relacione com o pipeline aberto de cada um.",
    requiredTools: ["query_seller_activity", "query_pipeline_snapshot"],
  },
  {
    key: "concentracao_carteira",
    title: "Concentração da carteira",
    description: "Quais contas concentram pipeline aberto e receita ganha.",
    group: "carteira",
    prompt:
      "Analise a concentração da carteira: quais contas concentram o pipeline aberto e a receita ganha dos últimos 12 meses, e qual o risco dessa concentração.",
    requiredTools: ["query_top_accounts"],
  },
  {
    key: "retrato_pipeline",
    title: "Retrato do pipeline agora",
    description: "Distribuição do pipeline aberto por estágio, origem e vendedor.",
    group: "funil",
    prompt:
      "Mostre o retrato atual do pipeline aberto: distribuição por estágio, por origem e por vendedor, com os gráficos que fizerem sentido.",
    requiredTools: ["query_pipeline_snapshot"],
  },
];
