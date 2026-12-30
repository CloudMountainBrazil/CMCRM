/**
 * Teto de custo por chamada e consulta pela chave (contrato do CMSaaS de 30/12/2026).
 * O teto é pedido ANTES de qualquer gasto; sem ele a chamada paga não sai.
 */

const KB = 1024;

/** O máximo que cada tarefa pode mandar e receber. Vale para o aviso e para a chamada. */
export interface PerfilDeIa {
  maxEntradaBytes: number;
  maxSaida?: number;
  maxImagens?: number;
  maxAudioBytes?: number;
}

export const PERFIL_PADRAO: PerfilDeIa = { maxEntradaBytes: 300 * KB, maxSaida: 4096 };

export const PERFIS: Record<string, PerfilDeIa> = {
  "sistema:ficha-presales": { maxEntradaBytes: 400 * KB, maxSaida: 4096 },
  "sistema:enriquecimento-edital": { maxEntradaBytes: 400 * KB, maxSaida: 2048 },
  "sistema:briefing-reuniao": { maxEntradaBytes: 400 * KB, maxSaida: 4096 },
  "sistema:explicacao-pontuacao-lead": { maxEntradaBytes: 16 * KB, maxSaida: 1024 },
  "sistema:ocr-cnpj": { maxEntradaBytes: 8 * KB, maxSaida: 512, maxImagens: 1 },
  /** Um lote: até 500 trechos de 800 caracteres. */
  "sistema:embeddings-documento": { maxEntradaBytes: 1200 * KB },
  /** O mesmo limite do envio de gravação (10 MB). */
  "sistema:transcricao-reuniao": { maxEntradaBytes: 0, maxAudioBytes: 10 * KB * KB },
};

export const perfilDaTarefa = (taskType: string): PerfilDeIa => PERFIS[taskType] ?? PERFIL_PADRAO;

export type OperacaoDeIa =
  "generate-json" | "generate-text" | "chat" | "embed-text" | "transcribe-audio";

export interface PedidoDeTeto {
  operation: OperacaoDeIa;
  task_type: string;
  provider?: string;
  model?: string;
  input_bytes?: number;
  images?: number;
  audio_bytes?: number;
  max_output_tokens?: number;
}

export interface Plataforma {
  baseUrl: string;
  apiKey: string;
}

export interface Teto {
  quoteId: string;
  maxUsd: number;
  /** Última PTAX gravada no CMSaaS; não garante o câmbio do fechamento. */
  ptax: number | null;
}

export type RespostaDoTeto =
  | { tipo: "teto"; teto: Teto }
  | { tipo: "recusa"; codigo: string; motivo: string }
  | { tipo: "indisponivel"; httpStatus: number; motivo: string };

export const MOTIVO_CMSAAS_SEM_TETO =
  "O CMSaaS desta instalação ainda não informa o custo máximo antes da chamada. A IA paga fica desligada até ele ser atualizado.";

/** Não chama fornecedor e não gasta IA. */
export async function pedirTeto(p: Plataforma, pedido: PedidoDeTeto): Promise<RespostaDoTeto> {
  let status: number;
  let corpo: Record<string, unknown>;
  try {
    const r = await fetch(`${p.baseUrl}/api/ai-proxy/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify(pedido),
    });
    status = r.status;
    corpo = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  } catch (erro) {
    return {
      tipo: "indisponivel",
      httpStatus: 0,
      motivo: erro instanceof Error ? erro.message : String(erro),
    };
  }
  const mensagem = typeof corpo.message === "string" ? corpo.message : `HTTP ${status}`;
  if (status >= 500 || status === 408 || status === 429)
    return { tipo: "indisponivel", httpStatus: status, motivo: mensagem };
  if (status === 401 || status === 403)
    return {
      tipo: "recusa",
      codigo: "cmsaas_recusou",
      motivo: `O CMSaaS não liberou a IA: ${mensagem}`,
    };
  if (status === 200 && corpo.available === false)
    return {
      tipo: "recusa",
      codigo: String(corpo.reason ?? "sem_teto"),
      motivo: `Não há custo máximo disponível para esta ação de IA, por isso ela não é executada. ${mensagem}`,
    };
  const maxUsd = corpo.max_billed_cost_usd;
  if (
    status === 200 &&
    corpo.available === true &&
    typeof corpo.quote_id === "string" &&
    typeof maxUsd === "number" &&
    Number.isFinite(maxUsd) &&
    maxUsd >= 0
  ) {
    const ptax = (corpo.brl_reference as { ptax_rate?: unknown } | null | undefined)?.ptax_rate;
    return {
      tipo: "teto",
      teto: {
        quoteId: corpo.quote_id,
        maxUsd,
        ptax: typeof ptax === "number" && ptax > 0 ? ptax : null,
      },
    };
  }
  if (status === 404 || status === 405 || status === 200)
    return { tipo: "recusa", codigo: "cmsaas_sem_teto", motivo: MOTIVO_CMSAAS_SEM_TETO };
  return {
    tipo: "recusa",
    codigo: `http_${status}`,
    motivo: `O CMSaaS recusou o pedido: ${mensagem}`,
  };
}

export interface Desfecho {
  outcome: "not_received" | "in_progress" | "charged" | "not_charged" | "uncertain";
  chargedUsd: number;
}

const DESFECHOS = new Set(["not_received", "in_progress", "charged", "not_charged", "uncertain"]);

/** `null` = não deu para saber (rede, CMSaaS antigo): nada muda. */
export async function consultarDesfecho(p: Plataforma, chave: string): Promise<Desfecho | null> {
  try {
    const r = await fetch(
      `${p.baseUrl}/api/ai-proxy/operations/${encodeURIComponent(chave)}?view=outcome`,
      { method: "GET", headers: { Authorization: `Bearer ${p.apiKey}` } },
    );
    if (r.status !== 200) return null;
    const c = (await r.json()) as { outcome?: unknown; charged_usd?: unknown };
    if (typeof c.outcome !== "string" || !DESFECHOS.has(c.outcome)) return null;
    const chargedUsd = Number(c.charged_usd ?? 0);
    if (c.outcome === "charged" && (!Number.isFinite(chargedUsd) || chargedUsd < 0)) return null;
    return { outcome: c.outcome as Desfecho["outcome"], chargedUsd };
  } catch {
    return null;
  }
}

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

/** Mede a entrada do mesmo jeito que o CMSaaS mede. */
export function medirPedido(
  operation: OperacaoDeIa,
  corpo: Record<string, unknown>,
): Pick<PedidoDeTeto, "input_bytes" | "images" | "audio_bytes"> & { arquivoSemTeto?: string } {
  if (operation === "transcribe-audio") {
    const audio = corpo.audio as { base64_data: string };
    return { audio_bytes: Buffer.from(audio.base64_data, "base64").length };
  }
  if (operation === "embed-text") return { input_bytes: bytes(JSON.stringify(corpo.texts)) };
  if (operation === "chat") {
    let images = 0;
    const texto = JSON.stringify(corpo.body, (_k, v: unknown) => {
      const tipo = (v as { type?: unknown } | null)?.type;
      if (tipo === "image_url" || tipo === "image") {
        images += 1;
        return { type: tipo };
      }
      return v;
    });
    return { input_bytes: bytes(texto), images };
  }
  let total = typeof corpo.prompt === "string" ? bytes(corpo.prompt) : 0;
  for (const campo of ["messages", "schema", "tools", "continue_from"])
    if (corpo[campo] !== undefined) total += bytes(JSON.stringify(corpo[campo]));
  const arquivos = (corpo.files as { mime_type: string }[] | undefined) ?? [];
  const semTeto = arquivos.find((f) => !f.mime_type.startsWith("image/"));
  return {
    input_bytes: total,
    images: arquivos.length,
    ...(semTeto ? { arquivoSemTeto: semTeto.mime_type } : {}),
  };
}

/** Teto de chamadas por execução (mesmo número do limite do gateway). */
const POR_EXECUCAO = 10;

export interface PassoDaAcao {
  operation: OperacaoDeIa;
  taskType: string;
  chamadas: number;
}

const agente = (taskType: string): PassoDaAcao => ({
  operation: "generate-text",
  taskType,
  chamadas: POR_EXECUCAO,
});
const uma = (operation: OperacaoDeIa, taskType: string): PassoDaAcao => ({
  operation,
  taskType,
  chamadas: 1,
});

const ACOES: Record<string, PassoDaAcao[]> = {
  ficha: [uma("generate-json", "sistema:ficha-presales")],
  explicacao: [uma("generate-text", "sistema:explicacao-pontuacao-lead")],
  // R4-3-005: mesma tarefa do CMSaaS que já resume reunião.
  "acoes-reuniao": [uma("generate-json", "sistema:briefing-reuniao")],
  "teste-ia": [uma("generate-text", "analise-ia")],
  "cnpj-imagem": [uma("generate-json", "sistema:ocr-cnpj")],
  gravacao: [
    uma("transcribe-audio", "sistema:transcricao-reuniao"),
    uma("generate-json", "sistema:briefing-reuniao"),
    agente("reunioes"),
  ],
  documento: [
    { operation: "embed-text", taskType: "sistema:embeddings-documento", chamadas: POR_EXECUCAO },
    uma("generate-json", "sistema:enriquecimento-edital"),
  ],
};

export const AGENTES_COM_IA = [
  "assistente-comercial",
  "comunicacao",
  "reunioes",
  "inteligencia-oportunidade",
  "qualidade-crm",
  "gestor-comercial",
  "inteligencia-conta",
  "analise-ia",
  "copiloto",
];

/** As chamadas que um botão pode gerar, no pior caso. `null` = ação desconhecida. */
export function passosDaAcao(acao: string): PassoDaAcao[] | null {
  if (acao.startsWith("agente:")) {
    const chave = acao.slice("agente:".length);
    return AGENTES_COM_IA.includes(chave) ? [agente(chave)] : null;
  }
  return Object.hasOwn(ACOES, acao) ? ACOES[acao]! : null;
}

/** O pedido de teto do pior caso de um passo: os máximos do perfil. */
export function pedidoMaximo(passo: PassoDaAcao): PedidoDeTeto {
  const p = perfilDaTarefa(passo.taskType);
  return {
    operation: passo.operation,
    task_type: passo.taskType,
    ...(passo.operation === "transcribe-audio"
      ? { audio_bytes: p.maxAudioBytes! }
      : { input_bytes: p.maxEntradaBytes }),
    ...(p.maxImagens ? { images: p.maxImagens } : {}),
    ...(p.maxSaida && passo.operation !== "embed-text" ? { max_output_tokens: p.maxSaida } : {}),
  };
}
