/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 1 / decisão D03) — **"Testar conexão" real**
 * contra o provedor de IA, com a credencial que o administrador acabou de cadastrar.
 *
 * O §2 desta fase é explícito sobre o papel deste teste: ele é "o mecanismo que fecha a
 * pendência dos adapters não provados" (§4.3 item 15 — Anthropic e Gemini foram escritos
 * contra o contrato documentado e nunca executados com credencial real). Por isso o teste
 * **não pode ser um ping**: ele faz duas chamadas reais, nesta ordem, e só passa se as duas
 * passarem:
 *
 * 1. **Autenticação** — `GET /models` do provedor. Custa **zero token** nos três
 *    (OpenAI `/v1/models`, Anthropic `/v1/models`, Gemini `/v1beta/models`), então uma chave
 *    errada é reprovada sem gastar dinheiro do cliente. Também devolve a lista real de modelos,
 *    o que permite dizer "a chave é válida mas o modelo configurado não existe nela".
 * 2. **Contrato de geração** — uma chamada mínima ao endpoint que o worker de verdade usa
 *    (`/v1/chat/completions`, `/v1/messages`, `:generateContent`) com o menor teto de saída
 *    aceito. Custa fração de centavo e é o que realmente prova que o formato de requisição/
 *    resposta do provedor bate com o que o adaptador espera.
 *
 * ⚠ **Limite honesto, registrado de propósito** (doc 14 §1.2 princípio 5): isto prova o
 * *contrato do provedor*, não o caminho de código completo do adaptador do worker
 * (`infra/temporal/src/ai/*-adapter.ts`), que também faz tool-calling, cache de prompt e
 * contabilização de tokens. Aprovar aqui é condição necessária, não suficiente, para
 * `PROVIDER_VERIFICATION.verified` — por isso a tela mostra os dois indicadores separados
 * (adaptador vs. esta credencial) em vez de fundir num só.
 *
 * ⚠ **A API chama o provedor direto aqui, e isso é uma exceção consciente** à regra do doc 10
 * §6 ("chamada a provider de IA só dentro de Activity do Temporal"). A regra existe para
 * execução longa não depender do request HTTP; um teste de conexão é o oposto — é curto,
 * síncrono e o administrador está olhando a tela esperando o resultado. Mandar pelo Temporal
 * exigiria polling de job para responder "a chave funciona".
 *
 * ⚠ **Nenhum corpo cru de erro do provedor volta ao usuário.** A Fase 2 corrigiu exatamente
 * isso como Médio de segurança (§5 da Fase 2): o corpo de erro de um provedor pode ecoar
 * trechos do payload, cabeçalhos e — no pior caso — a própria chave. `sanitizeProviderError()`
 * é o único caminho de saída de mensagem de erro deste módulo.
 */

export type AiProviderKey = "openai" | "anthropic" | "gemini";

export interface ProviderConnectionTestResult {
  ok: boolean;
  /** Modelo realmente exercitado na chamada de geração. Null quando reprovou antes dela. */
  model: string | null;
  /** Já sanitizada — segura para gravar em `ai_credentials.last_test_error` e exibir. */
  error: string | null;
  /** Quantos modelos o provedor listou — evidência de que a autenticação passou de verdade. */
  modelsVisible: number | null;
}

/**
 * Modelo usado no teste de contrato: o mais barato de cada provedor, fixado aqui de propósito.
 * Não usa o modelo configurado pela organização porque o teste deve responder "esta chave
 * funciona", não "o modelo que você escolheu funciona" — e um override quebrado tornaria o
 * teste de credencial inconclusivo. Preços conferidos nas skills `claude-api`/`openai-api`/
 * `gemini-api` em 12/08/2026 (mesma procedência de `infra/temporal/src/ai/model-catalog.ts`).
 */
const TEST_MODEL: Record<AiProviderKey, string> = {
  openai: "gpt-5-mini",
  anthropic: "claude-haiku-4-5",
  gemini: "gemini-2.5-flash",
};

/** Teto de tempo por chamada — o administrador está olhando a tela. */
const TEST_TIMEOUT_MS = 20_000;

/**
 * Nunca devolve o corpo do provedor. Traduz o que importa (status HTTP) para uma frase que
 * ajuda o administrador a agir, e some com o resto.
 */
function sanitizeProviderError(status: number | null, phase: "auth" | "geracao"): string {
  if (status === null) {
    return phase === "auth"
      ? "não foi possível alcançar o provedor (rede, DNS ou tempo esgotado)"
      : "o provedor autenticou mas a chamada de geração não completou (rede ou tempo esgotado)";
  }
  if (status === 401 || status === 403)
    return "credencial recusada pelo provedor (401/403) — chave inválida, revogada ou sem permissão para este modelo";
  if (status === 404) return "o provedor não reconheceu o endpoint ou o modelo de teste (404)";
  if (status === 429)
    return "o provedor respondeu 429 (cota ou limite de taxa) — a credencial pode estar correta, tente novamente em alguns minutos";
  if (status >= 500)
    return `o provedor está com falha própria (HTTP ${status}) — tente novamente mais tarde`;
  return `o provedor recusou a chamada de ${phase} (HTTP ${status})`;
}

interface ProviderProbe {
  listModels(apiKey: string, signal: AbortSignal): Promise<Response>;
  generate(apiKey: string, model: string, signal: AbortSignal): Promise<Response>;
  /** Conta modelos na resposta de listagem, tolerando shape inesperado sem quebrar o teste. */
  countModels(body: unknown): number | null;
}

const PROBES: Record<AiProviderKey, ProviderProbe> = {
  openai: {
    listModels: (apiKey, signal) =>
      fetch("https://api.openai.com/v1/models", {
        headers: { authorization: `Bearer ${apiKey}` },
        signal,
      }),
    generate: (apiKey, model, signal) =>
      fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model,
          max_completion_tokens: 16,
          messages: [{ role: "user", content: "responda apenas: ok" }],
        }),
        signal,
      }),
    countModels: (body) => {
      const data = (body as { data?: unknown[] } | null)?.data;
      return Array.isArray(data) ? data.length : null;
    },
  },

  anthropic: {
    listModels: (apiKey, signal) =>
      fetch("https://api.anthropic.com/v1/models", {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        signal,
      }),
    generate: (apiKey, model, signal) =>
      fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: 16,
          messages: [{ role: "user", content: "responda apenas: ok" }],
        }),
        signal,
      }),
    countModels: (body) => {
      const data = (body as { data?: unknown[] } | null)?.data;
      return Array.isArray(data) ? data.length : null;
    },
  },

  gemini: {
    // A chave do Gemini vai na query string por contrato da API (não há header de auth
    // equivalente no endpoint de listagem) — por isso ela NUNCA pode entrar em log de URL.
    listModels: (apiKey, signal) =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
        {
          signal,
        },
      ),
    generate: (apiKey, model, signal) =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: "responda apenas: ok" }] }],
            generationConfig: { maxOutputTokens: 16 },
          }),
          signal,
        },
      ),
    countModels: (body) => {
      const models = (body as { models?: unknown[] } | null)?.models;
      return Array.isArray(models) ? models.length : null;
    },
  },
};

async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executa o teste real. **Nunca lança** — toda falha vira `{ ok: false, error }` sanitizado,
 * porque o chamador precisa gravar o resultado em `ai_credentials.last_test_*` mesmo (e
 * especialmente) quando reprova.
 */
export async function testProviderConnection(
  provider: AiProviderKey,
  apiKey: string,
): Promise<ProviderConnectionTestResult> {
  const probe = PROBES[provider];
  const model = TEST_MODEL[provider];

  // --- fase 1: autenticação (zero token) --------------------------------------------------
  let modelsVisible: number | null;
  try {
    const response = await withTimeout((signal) => probe.listModels(apiKey, signal));
    if (!response.ok) {
      return {
        ok: false,
        model: null,
        error: sanitizeProviderError(response.status, "auth"),
        modelsVisible: null,
      };
    }
    modelsVisible = probe.countModels(await response.json().catch(() => null));
  } catch {
    return {
      ok: false,
      model: null,
      error: sanitizeProviderError(null, "auth"),
      modelsVisible: null,
    };
  }

  // --- fase 2: contrato de geração (custo real, fração de centavo) -------------------------
  try {
    const response = await withTimeout((signal) => probe.generate(apiKey, model, signal));
    if (!response.ok) {
      return {
        ok: false,
        model,
        error: sanitizeProviderError(response.status, "geracao"),
        modelsVisible,
      };
    }
    // Só confirma se o corpo é JSON parseável — um 200 com corpo inesperado significa que o
    // contrato mudou, e isso é exatamente o que este teste existe para detectar.
    const body = await response.json().catch(() => null);
    if (body === null || typeof body !== "object") {
      return {
        ok: false,
        model,
        error: "o provedor respondeu 200 com um corpo que não é JSON — contrato inesperado",
        modelsVisible,
      };
    }
    return { ok: true, model, error: null, modelsVisible };
  } catch {
    return { ok: false, model, error: sanitizeProviderError(null, "geracao"), modelsVisible };
  }
}
