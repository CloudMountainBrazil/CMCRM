/**
 * Cliente do agregado de consumo de IA do CMSaaS (`GET /api/ai-usage/summary`).
 *
 * **Por que a API fala com o CMSaaS direto, e não por Activity do Temporal.** O heartbeat e o
 * `ai-proxy` moram no worker porque *escrevem* (gravam o snapshot da instalação, gastam
 * dinheiro real) e precisam da durabilidade/retry do Temporal. Isto aqui é uma LEITURA de
 * tela: sem efeito colateral, sem custo, sem nada a retentar depois que a pessoa já fechou a
 * página. Passar por workflow criaria uma execução no histórico do Temporal a cada troca de
 * aba do recorte, o que é usar durabilidade para um GET. A API já chama serviço externo direto
 * com credencial própria em `cnpj-enrichment` (Econodata), então o padrão não é novo aqui.
 *
 * **TLS.** `saasmanager-01` serve certificado emitido pela CA interna, que não está no bundle
 * do Node. O worker resolve isso com `NODE_EXTRA_CA_CERTS` no próprio script de start
 * (`infra/temporal/package.json`) — e a Fase 14 do doc 10 já registrou o achado real de um
 * worker reiniciado sem essa variável virando "Workflow execution failed" sem causa. `apps/api`
 * passa a fazer o mesmo, apontando para o MESMO arquivo versionado (não uma segunda cópia da
 * CA, que é como as duas divergem depois de uma rotação).
 */

export type AiUsageGroupBy = "user" | "agent" | "task" | "trigger" | "provider";

/**
 * doc 21 Fase 2 — o recorte diário. Não é um `AiUsageGroupBy` porque não é um recorte que a
 * tela oferece ao usuário: é a matéria-prima da série do cartão de valor faturado, pedida à
 * parte. Do lado do CMSaaS as chaves das linhas são datas `YYYY-MM-DD` em UTC, e todo dia do
 * ciclo aparece, inclusive os sem chamada (zero medido, não ausência de medição).
 */
const GROUP_BY_DIA = "day";

/**
 * `groupBy=user` do CMCRM é `group_by=actor` do CMSaaS — do lado de lá a dimensão é "quem
 * originou a chamada" (um identificador opaco de ator, que pode não ser pessoa); do lado de cá
 * a tela pergunta "qual pessoa gastou". Os outros quatro têm o mesmo nome nos dois lados.
 */
const GROUP_BY_REMOTO: Record<AiUsageGroupBy, string> = {
  user: "actor",
  agent: "agent",
  task: "task",
  trigger: "trigger",
  provider: "provider",
};

export interface CmsaasUsageRow {
  /** `null` = chamadas sem atribuição naquela dimensão. Nunca é fundido com outra linha. */
  key: string | null;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  billed_cost_usd: number;
}

/**
 * Resposta real, conferida contra `saasmanager-01` em 21/08/2026 com a API key da instalação.
 *
 * Não existe `real_cost_usd` nem `markup_percent_applied` em nível nenhum — nem no total, nem
 * por linha —, e é assim de propósito: custo bruto e margem são dado da plataforma. Se um dia
 * aparecerem aqui, é defeito do CMSaaS, e este cliente não os repassa de qualquer forma
 * (o tipo abaixo é o recorte que sobe, não um espelho do corpo recebido).
 */
export interface CmsaasUsageSummary {
  success: boolean;
  group_by: string;
  cycle_start: string | null;
  cycle_end: string | null;
  total_billed_cost_usd: number;
  total_calls: number;
  /**
   * doc 21 Fase 2 — totais do ciclo ANTERIOR já fechado, a base de comparação do cartão de
   * valor faturado. Opcional no tipo porque um CMSaaS anterior a esta versão não o manda, e o
   * cartão precisa continuar exibindo o valor de hoje sem variação em vez de quebrar.
   *
   * Carrega só os dois totais: `markup_percent_at_close` é snapshot imutável do ciclo fechado e
   * não desce para a instalação, mesma regra de sempre.
   */
  previous_cycle?: {
    cycle_start: string;
    cycle_end: string;
    total_billed_cost_usd: number;
    total_calls: number;
  } | null;
  rows: CmsaasUsageRow[];
}

export interface CmsaasUsageFetchOk {
  ok: true;
  summary: CmsaasUsageSummary;
}

export interface CmsaasUsageFetchFail {
  ok: false;
  /** Já em português e legível na tela — quem lê é o admin, não o log. */
  message: string;
  httpStatus: number;
}

export type CmsaasUsageFetchResult = CmsaasUsageFetchOk | CmsaasUsageFetchFail;

function mensagemDeFalha(status: number, corpo: unknown): string {
  const doServidor =
    corpo !== null &&
    typeof corpo === "object" &&
    typeof (corpo as { message?: unknown }).message === "string"
      ? (corpo as { message: string }).message
      : null;
  if (status === 401) {
    return "O CMSaaS recusou a chave desta instalação (401). O consumo faturado não pode ser exibido até a chave ser corrigida.";
  }
  if (status === 403) {
    // U-INT-09-cmcrm (QA F2, 08/11/2026, INT-008/INT-017): não é mais "add-on ia_kb
    // desabilitado" -- a IA gerenciada é BASE do produto (CMSaaS Fase 11) e o CMSaaS só recusa
    // por instalação suspensa.
    return "O CMSaaS recusou a consulta de consumo de IA desta instalação (403) — confira o status da instalação em Administração → Subscrição.";
  }
  return doServidor ?? `O CMSaaS respondeu HTTP ${status} ao consultar o consumo de IA.`;
}

/**
 * Toda chamada a provedor externo com try/catch explícito e mensagem real (regra do doc 10,
 * §2) — aqui com uma exigência a mais: falha de rede **não** derruba a tela. O consumo tem
 * duas fontes (o faturado do CMSaaS e as execuções registradas localmente), e perder uma não
 * é motivo para esconder a outra; é motivo para dizer, na tela, qual delas não respondeu.
 */
export async function fetchCmsaasUsageSummary(
  opts: { baseUrl: string; apiKey: string },
  groupBy: AiUsageGroupBy,
  timeoutMs = 15_000,
): Promise<CmsaasUsageFetchResult> {
  const url = `${opts.baseUrl}/api/ai-usage/summary?group_by=${GROUP_BY_REMOTO[groupBy]}`;
  return buscar(url, opts.apiKey, timeoutMs);
}

/**
 * O mesmo agregado, no recorte diário — a série do ciclo para o cartão de valor faturado.
 * Separada de `fetchCmsaasUsageSummary` porque o parâmetro não é um `AiUsageGroupBy`: oferecer
 * "por dia" na lista de recortes da tela criaria uma aba que ninguém pediu.
 */
export async function fetchCmsaasDailySeries(
  opts: { baseUrl: string; apiKey: string },
  timeoutMs = 15_000,
): Promise<CmsaasUsageFetchResult> {
  return buscar(
    `${opts.baseUrl}/api/ai-usage/summary?group_by=${GROUP_BY_DIA}`,
    opts.apiKey,
    timeoutMs,
  );
}

async function buscar(
  url: string,
  apiKey: string,
  timeoutMs: number,
): Promise<CmsaasUsageFetchResult> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: abort.signal,
    });
  } catch (error) {
    // A causa técnica ("fetch failed") vai para o log, nunca para a tela.
    const causa = error instanceof Error ? error.message : String(error);
    console.warn(`CMSaaS: consumo faturado não lido (${causa})`);
    return {
      ok: false,
      httpStatus: 0,
      message: "Não foi possível falar com o CMSaaS para ler o consumo faturado.",
    };
  } finally {
    clearTimeout(timer);
  }

  let corpo: unknown;
  try {
    corpo = await response.json();
  } catch {
    return {
      ok: false,
      httpStatus: response.status,
      message: `O CMSaaS respondeu HTTP ${response.status} sem um corpo JSON legível.`,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      httpStatus: response.status,
      message: mensagemDeFalha(response.status, corpo),
    };
  }

  const summary = corpo as CmsaasUsageSummary;
  if (summary.success !== true || !Array.isArray(summary.rows)) {
    return {
      ok: false,
      httpStatus: response.status,
      message:
        "O CMSaaS respondeu 200 com um corpo fora do contrato esperado do agregado de consumo.",
    };
  }

  return { ok: true, summary };
}
