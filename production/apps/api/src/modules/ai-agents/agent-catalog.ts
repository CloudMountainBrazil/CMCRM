/**
 * Catálogo estático dos agentes de IA do produto: os 7 da Release 1 (doc 01 §10.2, Fase 10) +
 * "Inteligência de Conta" (doc 12 §3 Fase 16) + "Copiloto" (doc 12 §3 Fase 20), estes dois
 * aditivos — não fazem parte do doc 01 original. CMCRM-010: não escreva a contagem a mão em
 * tela nenhuma, ela já ficou presa em "8" uma vez quando o Copiloto chegou como 9º — leia o
 * tamanho deste array.
 * Reaproveitado por
 * `AiAgentsService` (validação/merge com `ai_agent_settings`) e duplicado tal qual em
 * `infra/temporal/src/ai/agent-catalog.ts` (mesmo motivo de `token-crypto.ts`/
 * `watch-renewal-timing.ts`: 2 processos independentemente deployáveis, sem pacote de
 * workspace compartilhado entre `apps/api` e `infra/temporal`) — MANTENHA OS DOIS EM SINCRONIA
 * se um agente mudar aqui.
 *
 * `baselineAutonomy`/`baselineActionLabel` vêm da tabela do doc 01 §11.2 (baseline do MVP),
 * mapeando a ação característica de cada agente para o padrão já decidido — nenhum nível
 * novo inventado. `realExecutionSupport` documenta honestamente o que esta fase prova de
 * ponta a ponta (ver relatório da Fase 10):
 * - 'full': lê dado real, chama o provider de IA de verdade, e (quando a ação exige
 *   aprovação) o efeito real da decisão é executado de verdade.
 * - 'read_only': lê dado real e chama o provider de IA de verdade, mas é só informativo
 *   (autonomia automática, doc 01 §11.2) — nunca gera uma ação que precise de aprovação.
 * - 'catalog_only': registrado no runtime (roda se disparado), mas sem prova real de ponta a
 *   ponta nesta fase — mesma disciplina de "progresso parcial, registrado, não escondido" já
 *   usada nas Fases 5/6/7 para integrações sem credencial real.
 *
 * CMCRM-009 (achado reaberto da F4): `description`/`baselineActionLabel` são texto exibido ao
 * cliente nas telas "Agentes e skills" e "Autonomia" (`AdminAiSkillsPage`/`AdminAiAutonomyPage`)
 * — por isso NUNCA levam referência de doc/fase/decisão interna, ainda que o resto deste arquivo
 * leve. Quem editar um agente aqui mantém essa regra, não só o texto atual.
 */
export type AgentKey =
  | "assistente-comercial"
  | "comunicacao"
  | "reunioes"
  | "inteligencia-oportunidade"
  | "qualidade-crm"
  | "gestor-comercial"
  | "inteligencia-conta"
  | "analise-ia"
  | "copiloto";

export type AutonomyLevel =
  | "automatico_informativo"
  | "pacote_aprovacao"
  | "aprovacao_antes_envio"
  | "sempre_humana"
  | "n5_opcional";

export interface AgentDefinition {
  key: AgentKey;
  name: string;
  description: string;
  targetTypes: Array<"lead" | "opportunity" | "company" | "none">;
  skills: string[];
  tools: string[];
  baselineAutonomy: AutonomyLevel;
  baselineActionLabel: string;
  realExecutionSupport: "full" | "read_only" | "catalog_only";
}

/**
 * Tools que devolvem **agregado da organização inteira**, sem recorte por dono (achado M5 da
 * revisão de segurança da Fase 5). Um agente que carrega qualquer uma delas entrega, por
 * conversa, o mesmo número que a tela de Relatórios entrega — então precisa da mesma permissão
 * que a tela, e não apenas de `business.write`.
 */
export const ORG_WIDE_TOOLS = new Set([
  "list_open_opportunities_summary",
  "query_stage_bottlenecks",
  "query_pipeline_forecast",
  "query_pipeline_hygiene",
  "query_win_rate_series",
  "query_pipeline_snapshot",
  "query_seller_activity",
  "query_lead_origin_performance",
  "query_top_accounts",
]);

export function agentReadsOrgWideData(definition: AgentDefinition): boolean {
  return definition.tools.some((tool) => ORG_WIDE_TOOLS.has(tool));
}

export const AGENT_CATALOG: AgentDefinition[] = [
  {
    key: "assistente-comercial",
    name: "Assistente Comercial",
    description:
      "Meu Dia, prioridades, busca, preparação de reunião, tarefas e próximos passos, perguntas em português sobre o CRM.",
    targetTypes: ["none"],
    skills: [
      "priorizar-tarefas-do-dia",
      "resumir-carteira",
      "responder-consulta-em-linguagem-natural",
    ],
    // Fase 4 do doc 20 — os dois sinais que faltavam (achado A06). Escopados ao viewer de
    // propósito: as versões org-wide (`query_stage_bottlenecks`, `query_pipeline_hygiene`)
    // fariam este agente exigir `reports.view` (achado M5), e ele é o agente do vendedor comum.
    tools: [
      "list_my_open_tasks",
      "list_my_leads",
      "list_my_opportunities",
      "list_my_stalled_opportunities",
      "list_my_pipeline_gaps",
    ],
    baselineAutonomy: "automatico_informativo",
    baselineActionLabel: "Resumo e preparação de reunião — automático e informativo.",
    realExecutionSupport: "full",
  },
  {
    key: "comunicacao",
    name: "Comunicação",
    description:
      "Gmail, Outlook e WhatsApp: reage à 1ª mensagem de uma conversa nova, resume, propõe rascunho de resposta real (aprovação antes do envio), extrai telefone/cargo da assinatura, decisor novo, compromisso e objeção reais. Sem empresa conhecida (webmail público, domínio novo), continua lendo e propõe um lead quando encontra sinal concreto de oportunidade.",
    targetTypes: ["lead", "company"],
    skills: [
      "resumir-thread",
      "classificar-urgencia",
      "rascunhar-resposta",
      "sugerir-lead-sem-empresa",
    ],
    tools: [
      "get_company",
      "get_latest_inbound_message",
      "get_account_contacts",
      "list_recent_communications",
    ],
    baselineAutonomy: "aprovacao_antes_envio",
    baselineActionLabel: "Rascunho de e-mail/WhatsApp — aprovação antes do envio.",
    realExecutionSupport: "full",
  },
  {
    key: "reunioes",
    name: "Reuniões",
    description:
      "Reunião real vira CRM real: tarefas dos itens de ação, contato novo, objeção e sugestão de mudança de etapa — tudo em UM pacote de aprovação.",
    targetTypes: ["opportunity"],
    skills: ["gerar-briefing-pre-reuniao", "extrair-decisoes-e-tarefas"],
    tools: ["list_recent_meetings", "list_opportunity_stage_options"],
    baselineAutonomy: "pacote_aprovacao",
    baselineActionLabel: "Tarefas extraídas — pacote de aprovação.",
    realExecutionSupport: "full",
  },
  {
    key: "inteligencia-oportunidade",
    name: "Inteligência de Oportunidade",
    description:
      "Saúde da oportunidade, riscos, pessoas envolvidas, objeções, dados ausentes, plano de avanço, recomendação de estágio, explicação da probabilidade.",
    targetTypes: ["opportunity"],
    skills: ["avaliar-saude-da-oportunidade", "explicar-probabilidade"],
    tools: ["get_opportunity", "list_opportunity_activities"],
    baselineAutonomy: "pacote_aprovacao",
    baselineActionLabel: "Alteração de estágio — pacote de aprovação.",
    realExecutionSupport: "full",
  },
  {
    key: "qualidade-crm",
    name: "Qualidade do CRM",
    description:
      "Duplicidades, dados incompletos, registros sem ação, associações e inconsistências, registros desatualizados.",
    targetTypes: ["lead", "company", "opportunity"],
    skills: ["detectar-dado-incompleto", "detectar-registro-sem-acao"],
    // `query_pipeline_hygiene` (doc 14 Fase 5 escopo 3, "higiene do funil"): o §2 manda REUSAR
    // este agente em vez de criar um nono. Ele já é o dono de "dados incompletos e registros
    // sem ação" — só lhe faltava enxergar o funil inteiro, e não apenas o alvo da execução.
    tools: ["get_lead", "get_company", "get_account_contacts", "query_pipeline_hygiene"],
    baselineAutonomy: "pacote_aprovacao",
    baselineActionLabel:
      "Tarefas extraídas (ou campo real resolvido sozinho) — pacote de aprovação.",
    realExecutionSupport: "full",
  },
  {
    key: "gestor-comercial",
    name: "Gestor Comercial",
    description:
      "Funil em risco, oportunidades paradas, previsão de vendas, concentração, orientação à equipe e resumo da equipe.",
    targetTypes: ["none"],
    skills: ["resumir-pipeline-em-risco", "gerar-forecast-simples"],
    // Doc 14 Fase 5 escopo 3: as 3 tools novas são o que torna a IA do Pipeline possível —
    // antes o agente só tinha um agregado sem tempo, sem conversão e sem histórico, e
    // "gargalo" era necessariamente chute.
    tools: [
      "list_open_opportunities_summary",
      "query_stage_bottlenecks",
      "query_pipeline_forecast",
      "query_pipeline_hygiene",
    ],
    baselineAutonomy: "automatico_informativo",
    baselineActionLabel: "Resumo e preparação de reunião — automático e informativo.",
    realExecutionSupport: "full",
  },
  {
    key: "inteligencia-conta",
    name: "Inteligência de Conta",
    description:
      "Análise da conta de uma vez: sumário executivo, quanto da compra do cliente já é nosso, poder de compra justificado, mapa de influência, próximas ações, preparo de reunião e temas, objeções e sentimento. Os números (saúde da conta, riscos, onde vender mais e comparação) são calculados pelo sistema.",
    targetTypes: ["company"],
    skills: ["sintetizar-mapa-de-influencia", "estimar-sow-e-poder-de-compra"],
    // Fase 6 do doc 14 — pré-requisito do §2: sem estas 4, os grupos "ação e contexto" e
    // "conversa e comparação" da aba Inteligência não teriam matéria-prima real.
    tools: [
      "get_company",
      "get_account_contacts",
      "list_company_opportunities",
      "list_recent_communications",
      "list_company_meetings",
      "list_company_tasks",
      "list_company_proposals",
      "search_company_documents",
    ],
    baselineAutonomy: "automatico_informativo",
    baselineActionLabel: "Análise de inteligência de conta — automática e informativa.",
    realExecutionSupport: "full",
  },
  {
    key: "analise-ia",
    name: "Análise de IA",
    description:
      "Análise sob pedido, escrito em português: monta os gráficos e tabelas que a resposta precisa, por período, trimestre ou comparação.",
    targetTypes: ["none"],
    skills: ["responder-pedido-analitico-livre", "compor-grafico-e-tabela-sob-demanda"],
    // Fase 6 do doc 14: 4 → 8. A galeria de análises prontas pergunta por gargalo, previsão,
    // higiene e ranking de contas — nenhuma tinha ferramenta que respondesse com dado real.
    tools: [
      "query_win_rate_series",
      "query_pipeline_snapshot",
      "query_seller_activity",
      "query_lead_origin_performance",
      "query_stage_bottlenecks",
      "query_pipeline_forecast",
      "query_pipeline_hygiene",
      "query_top_accounts",
    ],
    baselineAutonomy: "automatico_informativo",
    baselineActionLabel: "Análise de IA — automática e informativa.",
    realExecutionSupport: "full",
  },
  {
    key: "copiloto",
    name: "Copiloto",
    description:
      "Assistente de conversa disponível em qualquer tela: responde dúvida de uso e perguntas sobre os dados do CRM que o usuário pode ver.",
    targetTypes: ["none"],
    skills: ["responder-duvida-de-produto", "consultar-dado-real-do-crm-com-escopo"],
    tools: [
      "copilot_list_opportunities",
      "copilot_get_proposal",
      "copilot_search_opportunity_documents",
      "copilot_seller_performance",
      "copilot_list_tasks",
      "copilot_list_meetings",
      "copilot_list_communications",
      "copilot_search_help",
    ],
    baselineAutonomy: "automatico_informativo",
    baselineActionLabel: "Resposta conversacional — automática e informativa.",
    realExecutionSupport: "full",
  },
];

export function getAgentDefinition(key: string): AgentDefinition | undefined {
  return AGENT_CATALOG.find((agent) => agent.key === key);
}
