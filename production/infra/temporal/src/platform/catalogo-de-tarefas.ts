import { AGENT_RUNTIME_CATALOG } from "../ai/agent-catalog.js";

/**
 * Fase 4 de `docs/cdc/14-integracao-cmcrm.md`, item 1 (ADR 0013 §2.6) — o catálogo REAL de
 * tarefas de IA do CMCRM, para o CMSaaS adotar em vez da cópia de 6 entradas que mantinha
 * escrita à mão (duas delas com o nome errado: `sistema:transcricao` contra
 * `sistema:transcricao-reuniao`, `sistema:briefing` contra `sistema:briefing-reuniao`).
 *
 * As 14 chaves reais: os 10 agentes de `agent-catalog.ts` (a MESMA fonte que
 * `AGENT_RUNTIME_CATALOG` já é para o runtime — nenhuma lista nova, nenhuma terceira cópia) mais
 * as 4 `sistema:*` da migration 0039 do CMCRM.
 *
 * `capability` é o que o CMSaaS usa para saber que MODELO oferecer para cada tarefa: nenhum dos
 * 10 agentes é `audio`/`embedding` (eles conversam — texto), e as 4 `sistema:*` são onde a
 * modalidade de verdade importa. Errar isso não é uma tela feia: é oferecer um modelo de chat
 * para transcrever áudio.
 */
export interface TarefaDoCatalogo {
  key: string;
  label: string;
  capability: "vision" | "web_search" | "text" | "audio" | "embedding";
  requires_module?: string | null;
}

export function catalogoDeTarefasDeIa(): TarefaDoCatalogo[] {
  return [
    ...AGENT_RUNTIME_CATALOG.map((agente) => ({ key: agente.key, label: agente.name, capability: "text" as const })),
    { key: "sistema:transcricao-reuniao", label: "Transcrição de Reuniões", capability: "audio" as const },
    { key: "sistema:briefing-reuniao", label: "Briefing de Reunião", capability: "text" as const },
    { key: "sistema:ocr-cnpj", label: "OCR de Cartão CNPJ", capability: "vision" as const },
    { key: "sistema:embeddings-documento", label: "Embeddings de Documentos", capability: "embedding" as const },
    // F2 do doc 16 (D09): a leitura do edital que monta a ficha da demanda de pré-vendas. É
    // declarada aqui porque o CMSaaS SUBSTITUI o catálogo dele por esta lista — uma tarefa que
    // não aparecer aqui vira consumo sem nome no painel de quem paga.
    { key: "sistema:ficha-presales", label: "Ficha de Demanda de Pré-vendas", capability: "text" as const },
    // Ordem do dono, 23/09/2026: enriquecimento da Oportunidade a partir da análise do edital
    // (`proposeOpportunityEnrichmentActivity`, fim de `documentProcessingWorkflow`). Tarefa de
    // raciocínio (`ai/model-catalog.ts`), não a mesma de `sistema:ficha-presales` — roda mais
    // cedo (assim que o documento termina de processar, não só quando o vendedor abre o envio
    // ao PreSales) e persiste em `opportunity_enrichment_suggestions`, não numa tela.
    { key: "sistema:enriquecimento-edital", label: "Enriquecimento de Oportunidade por Edital", capability: "text" as const },
    // Fase 4, keytask K-E2 (doc 05, decisao do dono 19/10/2026): explicacao em texto de
    // computeLeadScore() (apps/api/src/modules/leads/lead-score.ts) -- o numero e
    // deterministico, so a explicacao em linguagem natural passa por IA. Sob demanda (botao
    // proprio na ficha do lead) e cacheada em leads.score_explanation; nunca a chamada em
    // lote nem automatica na abertura da ficha, as duas recusadas por custo pelo dono.
    { key: "sistema:explicacao-pontuacao-lead", label: "Explicacao da Pontuacao do Lead", capability: "text" as const },
  ];
}
