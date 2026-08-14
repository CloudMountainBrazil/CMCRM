/**
 * Fase 2 do plano de produção (doc 14 §2) — **seleção de modelo por tipo de tarefa**.
 *
 * Antes desta fase TODA tarefa de IA usava o mesmo modelo barato, um por provedor
 * (`agent-runtime.ts` `MODEL_BY_PROVIDER`), sem distinção entre extrair um CNPJ de uma imagem
 * e analisar uma conta inteira — e a tabela de preços "nunca foi conferida contra fatura, por
 * admissão própria" no comentário do próprio arquivo.
 *
 * ## Procedência dos preços — NÃO editar de memória
 * Todos os números abaixo foram lidos das referências de API oficiais (skills `claude-api`,
 * `openai-api`, `gemini-api`) em **2026-08-12** (`PRICING_VERIFIED_AT`), que por sua vez
 * carregam a data de coleta de cada provedor:
 * - Anthropic: tabela de modelos da referência `claude-api` (cache 2026-06-24).
 * - OpenAI: `openai-api/models.md` (cache 2026-08-08, de `developers.openai.com/api/docs/pricing`).
 * - Google: `gemini-api/models.md` (cache 2026-08-08, de `ai.google.dev/gemini-api/docs/models`).
 *
 * Preço muda rápido: ao revisar, reconsulte as três referências e mova `PRICING_VERIFIED_AT`
 * junto — um preço desatualizado aqui faz o painel de orçamento mentir de novo, que é
 * exatamente o defeito que esta fase existe para corrigir.
 *
 * ## Nota sobre preço promocional
 * `claude-sonnet-5` tem preço introdutório US$ 2,00/US$ 10,00 por 1M até 2026-08-31; aqui fica
 * registrado o preço CHEIO (US$ 3,00/US$ 15,00) de propósito — subestimar custo é pior do que
 * superestimar, e o promocional expira em três semanas.
 */

export type AiProvider = "openai" | "anthropic" | "gemini";

/**
 * Eixo de decisão do doc 14 §2 ("Escopo — modelo por tarefa"). O nome do tipo descreve a
 * NATUREZA da tarefa, nunca o modelo — trocar de modelo é editar o catálogo, não o chamador.
 */
export type AiTaskType =
  /** Extração/classificação estruturada — OCR de CNPJ, extração de assinatura, qualificação inicial de lead. Modelo rápido e barato. */
  | "extracao"
  /** Redação assistida — rascunho de e-mail, resumo/briefing de reunião, digest. Modelo intermediário. */
  | "redacao"
  /** Raciocínio e análise — inteligência de conta, Análise de IA, previsão, copiloto multi-turno. Modelo forte. */
  | "raciocinio"
  /** Embeddings (RAG de documentos) — modelo especializado, só OpenAI hoje. */
  | "embeddings"
  /** Transcrição de gravação de reunião — modelo especializado, cobrado por MINUTO de áudio, não por token. */
  | "transcricao";

export interface ModelPricing {
  /** USD por 1M tokens de entrada. */
  inputPer1M: number;
  /** USD por 1M tokens de saída. */
  outputPer1M: number;
  /**
   * USD por 1M tokens de entrada servidos do cache de prompt. `null` = provedor não cobra
   * diferente (ou não há cache). OpenAI e Anthropic cobram ~10% do preço de entrada.
   */
  cachedInputPer1M: number | null;
  /**
   * USD por 1M tokens gravados no cache (Anthropic cobra 1,25x a entrada no write de 5min).
   * `null` = provedor não cobra write separado (OpenAI/Gemini).
   */
  cacheWritePer1M: number | null;
}

export interface ModelSpec {
  /** Id exato do modelo no provedor — nunca construir por concatenação. */
  model: string;
  pricing: ModelPricing;
  /**
   * Mínimo de tokens do prefixo para o cache de prompt entrar em vigor. Abaixo disso o
   * provedor **silenciosamente não cacheia** (nenhum erro, `cache_read` fica 0) — é o alerta
   * literal do doc 14 §2 item 2. Valor por MODELO, não por provedor.
   */
  promptCacheMinTokens: number;
  /**
   * `true` = o cache exige marcador explícito na requisição (Anthropic `cache_control`).
   * `false` = o provedor cacheia sozinho o prefixo repetido (OpenAI automático a partir de
   * 1024 tokens; Gemini "implicit caching" a partir de 2048 nos modelos 2.5).
   */
  requiresExplicitCacheControl: boolean;
  /** Aceita imagem na entrada — obrigatório para o OCR de CNPJ. */
  supportsVision: boolean;
}

/** Data em que os preços/ids abaixo foram conferidos contra as referências oficiais. */
export const PRICING_VERIFIED_AT = "2026-08-12";

const OPENAI_EXTRACAO: ModelSpec = {
  // Visão confirmada na referência (necessário para o OCR de CNPJ) e o modelo mais barato
  // entre os confirmadamente multimodais da OpenAI. É também o modelo que `briefing.ts`/
  // `vision-cnpj-extractor.ts` já usavam — aqui ele deixa de ser "o modelo de tudo" e passa a
  // ser especificamente o modelo de extração.
  model: "gpt-4o-mini",
  pricing: { inputPer1M: 0.15, outputPer1M: 0.6, cachedInputPer1M: 0.075, cacheWritePer1M: null },
  promptCacheMinTokens: 1024,
  requiresExplicitCacheControl: false,
  supportsVision: true,
};

/**
 * Catálogo real: provedor → tipo de tarefa → modelo. Nem todo provedor cobre todo tipo
 * (`embeddings`/`transcricao` só existem na OpenAI hoje) — `resolveModelSpec` trata isso.
 */
export const MODEL_CATALOG: Record<AiProvider, Partial<Record<AiTaskType, ModelSpec>>> = {
  openai: {
    extracao: OPENAI_EXTRACAO,
    redacao: {
      model: "gpt-5-mini",
      pricing: { inputPer1M: 0.25, outputPer1M: 2.0, cachedInputPer1M: 0.025, cacheWritePer1M: null },
      promptCacheMinTokens: 1024,
      requiresExplicitCacheControl: false,
      supportsVision: true,
    },
    raciocinio: {
      model: "gpt-5",
      pricing: { inputPer1M: 1.25, outputPer1M: 10.0, cachedInputPer1M: 0.125, cacheWritePer1M: null },
      promptCacheMinTokens: 1024,
      requiresExplicitCacheControl: false,
      supportsVision: true,
    },
    embeddings: {
      model: "text-embedding-3-small",
      pricing: { inputPer1M: 0.02, outputPer1M: 0, cachedInputPer1M: null, cacheWritePer1M: null },
      promptCacheMinTokens: Number.POSITIVE_INFINITY,
      requiresExplicitCacheControl: false,
      supportsVision: false,
    },
    transcricao: {
      // whisper-1 é cobrado por MINUTO de áudio (US$ 0,006/min, ver `openai-whisper.ts`), não
      // por token — os campos de preço por token ficam zerados de propósito para não somar
      // custo errado; quem cobra transcrição é `transcriptionCostUsd`.
      model: "whisper-1",
      pricing: { inputPer1M: 0, outputPer1M: 0, cachedInputPer1M: null, cacheWritePer1M: null },
      promptCacheMinTokens: Number.POSITIVE_INFINITY,
      requiresExplicitCacheControl: false,
      supportsVision: false,
    },
  },
  anthropic: {
    extracao: {
      model: "claude-haiku-4-5",
      pricing: { inputPer1M: 1.0, outputPer1M: 5.0, cachedInputPer1M: 0.1, cacheWritePer1M: 1.25 },
      // ⚠ 4096 tokens — o mais alto de todo o catálogo. É o caso concreto do alerta do doc 14
      // §2 item 2: um prefixo de guardrail + system prompt + schemas menor que isso NÃO cacheia
      // neste modelo, mesmo com `cache_control` presente e sem nenhum erro.
      promptCacheMinTokens: 4096,
      requiresExplicitCacheControl: true,
      supportsVision: true,
    },
    redacao: {
      model: "claude-sonnet-5",
      // Preço CHEIO (o introdutório 2,00/10,00 expira em 2026-08-31 — ver cabeçalho).
      pricing: { inputPer1M: 3.0, outputPer1M: 15.0, cachedInputPer1M: 0.3, cacheWritePer1M: 3.75 },
      promptCacheMinTokens: 1024,
      requiresExplicitCacheControl: true,
      supportsVision: true,
    },
    raciocinio: {
      model: "claude-opus-5",
      pricing: { inputPer1M: 5.0, outputPer1M: 25.0, cachedInputPer1M: 0.5, cacheWritePer1M: 6.25 },
      promptCacheMinTokens: 512,
      requiresExplicitCacheControl: true,
      supportsVision: true,
    },
  },
  gemini: {
    extracao: {
      model: "gemini-2.5-flash-lite",
      pricing: { inputPer1M: 0.1, outputPer1M: 0.4, cachedInputPer1M: 0.01, cacheWritePer1M: null },
      promptCacheMinTokens: 2048,
      requiresExplicitCacheControl: false,
      supportsVision: true,
    },
    redacao: {
      model: "gemini-2.5-flash",
      pricing: { inputPer1M: 0.3, outputPer1M: 2.5, cachedInputPer1M: 0.03, cacheWritePer1M: null },
      promptCacheMinTokens: 2048,
      requiresExplicitCacheControl: false,
      supportsVision: true,
    },
    raciocinio: {
      model: "gemini-2.5-pro",
      pricing: { inputPer1M: 1.25, outputPer1M: 10.0, cachedInputPer1M: 0.125, cacheWritePer1M: null },
      promptCacheMinTokens: 2048,
      requiresExplicitCacheControl: false,
      supportsVision: true,
    },
  },
};

/**
 * Tipo de tarefa de cada agente do runtime. Substitui o "todo agente usa o mesmo modelo
 * barato" — cada linha é uma decisão de custo/qualidade explícita e revisável.
 */
export const AGENT_TASK_TYPE: Record<string, AiTaskType> = {
  // Extração/classificação a partir de dado já estruturado: barato basta.
  "assistente-comercial": "extracao",
  "atendimento-inicial-whatsapp": "extracao",
  "qualidade-crm": "extracao",
  // Redação real endereçada a um humano externo.
  comunicacao: "redacao",
  reunioes: "redacao",
  // Raciocínio: cruzam várias fontes e a saída embasa decisão comercial.
  "inteligencia-oportunidade": "raciocinio",
  "gestor-comercial": "raciocinio",
  "inteligencia-conta": "raciocinio",
  "analise-ia": "raciocinio",
  copiloto: "raciocinio",
};

/** Tipo de tarefa quando o agente não está no mapa (agente novo sem classificação explícita). */
export const DEFAULT_TASK_TYPE: AiTaskType = "extracao";

export function taskTypeForAgent(agentKey: string): AiTaskType {
  return AGENT_TASK_TYPE[agentKey] ?? DEFAULT_TASK_TYPE;
}

/**
 * Sobrescrita por organização (`organizations.ai_model_overrides`, migration 0039):
 * `{ "raciocinio": { "provider": "anthropic", "model": "claude-opus-5" } }`. Só o `model` é
 * obrigatório; o preço vem do catálogo quando o id bate com uma entrada conhecida, e quando
 * NÃO bate o custo é calculado com o preço da entrada base do mesmo tipo de tarefa e a
 * execução fica marcada como preço estimado (`pricingSource: "fallback"`) — nunca inventamos
 * preço de um modelo que não conferimos.
 */
export interface ModelOverride {
  provider?: AiProvider;
  model?: string;
}
export type ModelOverrides = Partial<Record<AiTaskType, ModelOverride>>;

export interface ResolvedModel {
  provider: AiProvider;
  taskType: AiTaskType;
  spec: ModelSpec;
  /** `catalog` = preço conferido para este id exato; `fallback` = preço do modelo base do tipo (estimativa declarada). */
  pricingSource: "catalog" | "fallback";
}

/**
 * Resolve provedor+tipo de tarefa para um modelo real. Cai para `extracao` quando o provedor
 * não tem entrada para aquele tipo (ex. Anthropic/Gemini não fazem embeddings aqui).
 */
export function resolveModelSpec(provider: AiProvider, taskType: AiTaskType, overrides?: ModelOverrides | null): ResolvedModel {
  const byProvider = MODEL_CATALOG[provider];
  const base = byProvider[taskType] ?? byProvider[DEFAULT_TASK_TYPE] ?? OPENAI_EXTRACAO;
  const override = overrides?.[taskType];

  if (override?.model && override.model !== base.model) {
    const known = Object.values(MODEL_CATALOG)
      .flatMap((byTask) => Object.values(byTask))
      .find((spec): spec is ModelSpec => Boolean(spec) && spec.model === override.model);
    if (known) return { provider, taskType, spec: known, pricingSource: "catalog" };
    return { provider, taskType, spec: { ...base, model: override.model }, pricingSource: "fallback" };
  }

  return { provider, taskType, spec: base, pricingSource: "catalog" };
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  /** Tokens de entrada servidos do cache (subconjunto de `inputTokens` na contabilidade da OpenAI/Gemini; campo próprio na Anthropic). */
  cachedInputTokens?: number;
  /** Tokens gravados no cache nesta chamada (só Anthropic cobra separado). */
  cacheWriteTokens?: number;
}

/**
 * Custo real em USD de uma chamada. Tokens cacheados saem do preço cheio de entrada e entram
 * no preço de cache — sem isso o cache de prompt economizaria dinheiro de verdade e o painel
 * continuaria reportando o valor errado (só que agora para MAIS).
 */
export function computeCostUsd(spec: ModelSpec, usage: TokenUsage): number {
  const cached = Math.max(0, usage.cachedInputTokens ?? 0);
  const written = Math.max(0, usage.cacheWriteTokens ?? 0);
  const uncachedInput = Math.max(0, usage.inputTokens - cached);

  const cachedRate = spec.pricing.cachedInputPer1M ?? spec.pricing.inputPer1M;
  const writeRate = spec.pricing.cacheWritePer1M ?? spec.pricing.inputPer1M;

  const total =
    (uncachedInput / 1_000_000) * spec.pricing.inputPer1M +
    (cached / 1_000_000) * cachedRate +
    (written / 1_000_000) * writeRate +
    (Math.max(0, usage.outputTokens) / 1_000_000) * spec.pricing.outputPer1M;

  // 6 casas: US$ 0,000001 é a menor unidade que qualquer preço deste catálogo produz numa
  // chamada de 1 token; arredondar mais grosso zeraria execuções pequenas de verdade.
  return Math.round(total * 1_000_000) / 1_000_000;
}

/**
 * Ordem de tentativa entre provedores (doc 14 §2: "com fallback entre provedores (hoje
 * inexistente)"). O primeiro é o provedor escolhido pela organização; os demais só entram se
 * houver credencial REAL disponível para eles — quem monta a lista de credenciais é a
 * Activity (`runAiAgentActivity`), este módulo só define a ordem de preferência.
 */
export const PROVIDER_FALLBACK_ORDER: AiProvider[] = ["openai", "anthropic", "gemini"];

export function providerChain(primary: AiProvider): AiProvider[] {
  return [primary, ...PROVIDER_FALLBACK_ORDER.filter((p) => p !== primary)];
}

/**
 * Estado de verificação REAL de cada adaptador (doc 14 §2 "Escopo — adapters não provados").
 * `openai` está provado desde a Fase 10 (doc 10) e continua sendo exercitado por toda a suíte.
 * Anthropic e Gemini nunca foram executados contra uma credencial verdadeira — enquanto isso
 * for verdade, a UI de credenciais mostra o provedor como NÃO VERIFICADO em vez de oferecer
 * como se estivesse provado. Este é o valor que a API expõe em `GET /ai-agents/providers`.
 */
export const PROVIDER_VERIFICATION: Record<AiProvider, { verified: boolean; verifiedAt: string | null; note: string }> = {
  openai: {
    verified: true,
    verifiedAt: "2026-08-12",
    note: "Provado ponta a ponta com credencial real (chave de plataforma OPENAI_API_KEY) — agentes, briefing, transcrição, embeddings e OCR.",
  },
  anthropic: {
    verified: false,
    verifiedAt: null,
    note: "Adaptador implementado contra o contrato documentado da Messages API, mas NUNCA executado com credencial Anthropic real. Não use em produção sem antes rodar a verificação de conexão.",
  },
  gemini: {
    verified: false,
    verifiedAt: null,
    note: "Adaptador implementado contra o contrato documentado de generateContent, mas NUNCA executado com credencial Google real. Não use em produção sem antes rodar a verificação de conexão.",
  },
};
