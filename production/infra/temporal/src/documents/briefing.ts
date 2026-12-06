import { gerarTextoViaGateway, type GatewayOptions } from "ai-gateway";
import { resolveModelSpec } from "../ai/model-catalog.js";

export interface BriefingUsage {
  /** IAcache (D17): a chamada saiu pelo provedor direto. */
  offline?: boolean;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  costUsd: number;
}

/**
 * Fase 2 (doc 14 §2, "modelo por tarefa") — o briefing de reunião é **redação assistida** pelo
 * eixo de decisão do plano ("rascunho de e-mail, resumo de reunião, digest → intermediário"),
 * não extração. O modelo e o preço saem do catálogo central (`ai/model-catalog.ts`), com
 * procedência e data de verificação, em vez do par hardcoded que existia aqui — que, além de
 * fixar o modelo mais barato para uma tarefa de redação, duplicava a tabela de preços.
 */
const BRIEFING_MODEL_SPEC = resolveModelSpec("openai", "redacao").spec;
export const BRIEFING_MODEL = BRIEFING_MODEL_SPEC.model;

export interface MeetingBriefing {
  summary: string;
  actionItems: string[];
}

/**
 * Chamada real e direta à API de Chat Completions da OpenAI (`fetch` puro, mesma decisão de
 * custo/benefício já usada para embeddings/transcrição/Graph API) — gera um briefing real a
 * partir da transcrição real da reunião (doc 10 §3 Fase 6: "transcrição + briefing").
 * Não é o `ai-agents` da Fase 10 (que ainda não existe em produção) — é uma chamada
 * específica e isolada deste módulo, com `response_format: json_object` para devolver um
 * objeto estruturado real, sem parsing frágil de texto livre.
 */
/**
 * Fase 4 do doc 14 (D11) — deixou de falar direto com a OpenAI e passou a ir pelo ai-proxy do
 * CMSaaS.
 *
 * Esta chamada SEMPRE coube nas rotas que já existiam: é um `chat/completions` com
 * `response_format: json_object`, que é exatamente o que `generate-json` faz. O que faltava não
 * era caminho técnico, era a decisão — e enquanto ela saía daqui direto, o custo dela não gerava
 * linha em `ai_proxy_usage_logs` do CMSaaS.
 *
 * O que se perde na tradução, e está declarado: o proxy recebe um `prompt` único, então o par
 * system+user vira um texto só. O conteúdo é o mesmo, na mesma ordem; o que muda é que a
 * instrução deixa de viajar no campo `system`. Para este briefing isso não altera o resultado
 * (é uma instrução de formato, seguida por um conteúdo), e a alternativa — um campo `system`
 * próprio no contrato do proxy — só se justificaria com mais de um chamador precisando dele.
 *
 * `usage.costUsd` passa a ser o COBRADO pelo CMSaaS: `computeCostUsd` estimava por conta própria,
 * e manter os dois daria dois números para a mesma chamada, sendo que o que a organização paga é
 * o de lá.
 */
export async function generateMeetingBriefing(
  gateway: GatewayOptions,
  input: { title: string; attendeeNames: string[]; transcript: string },
): Promise<{ briefing: MeetingBriefing; usage: BriefingUsage }> {
  const instrucao =
    "Você resume reuniões comerciais de CRM B2B em português do Brasil. Responda só com um objeto JSON " +
    '{"summary": string, "actionItems": string[]} — summary é um resumo objetivo de até 3 frases; ' +
    "actionItems é uma lista curta de próximos passos concretos mencionados na transcrição (pode ser vazia se a transcrição não tiver conteúdo semântico real).";
  const conteudo =
    `Reunião: "${input.title}"\n` +
    `Participantes: ${input.attendeeNames.join(", ") || "não informado"}\n` +
    `Transcrição:\n${input.transcript || "(transcrição vazia)"}`;

  const resultado = await gerarTextoViaGateway(
    gateway,
    {
      taskType: "sistema:briefing-reuniao",
      prompt: `${instrucao}\n\n${conteudo}`,
      json: true,
    },
    { agentKey: "sistema:briefing-reuniao", triggerType: "automation" }
  );
  // A Activity que chama isto é `assincrono`, então uma falha já teria sido lançada pelo gateway.
  // Este ramo guarda a mudança de natureza que alguém possa fazer sem perceber.
  if (!resultado.ok) throw new Error(resultado.motivo);

  let parsed: { summary?: string; actionItems?: string[] };
  try {
    parsed = JSON.parse(resultado.dados.text || "{}");
  } catch {
    parsed = { summary: resultado.dados.text, actionItems: [] };
  }
  const usage: BriefingUsage = {
    inputTokens: resultado.dados.inputTokens,
    outputTokens: resultado.dados.outputTokens,
    // O proxy não devolve a contagem de tokens cacheados nesta rota (só na de conversa), então o
    // campo fica em 0 — e 0 aqui significa "não sabemos", não "não houve cache". O desconto real,
    // se houve, já está DENTRO do custo cobrado, que é calculado do lado do CMSaaS.
    cachedInputTokens: 0,
    costUsd: resultado.custoCobradoUsd,
    ...(resultado.origem === "offline" ? { offline: true } : {}),
  };
  return { briefing: { summary: parsed.summary ?? "", actionItems: parsed.actionItems ?? [] }, usage };
}
