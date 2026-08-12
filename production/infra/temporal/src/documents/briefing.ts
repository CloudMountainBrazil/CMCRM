import { computeCostUsd, resolveModelSpec } from "../ai/model-catalog.js";

export interface BriefingUsage {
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
export async function generateMeetingBriefing(apiKey: string, input: { title: string; attendeeNames: string[]; transcript: string }): Promise<{ briefing: MeetingBriefing; usage: BriefingUsage }> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: BRIEFING_MODEL,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Você resume reuniões comerciais de CRM B2B em português do Brasil. Responda só com um objeto JSON " +
            '{"summary": string, "actionItems": string[]} — summary é um resumo objetivo de até 3 frases; ' +
            "actionItems é uma lista curta de próximos passos concretos mencionados na transcrição (pode ser vazia se a transcrição não tiver conteúdo semântico real).",
        },
        {
          role: "user",
          content: `Reunião: "${input.title}"\nParticipantes: ${input.attendeeNames.join(", ") || "não informado"}\nTranscrição:\n${input.transcript || "(transcrição vazia)"}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`OpenAI chat completions (briefing) falhou: ${response.status} ${await response.text()}`);
  }
  const body = (await response.json()) as {
    choices: Array<{ message: { content: string } }>;
    usage: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } };
  };
  const raw = body.choices[0]?.message.content ?? "{}";
  let parsed: { summary?: string; actionItems?: string[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = { summary: raw, actionItems: [] };
  }
  // Fase 2: cache de prompt da OpenAI é automático (prefixo estável ≥1024 tokens); o system
  // prompt deste briefing é idêntico em toda reunião, então o desconto aparece sozinho aqui.
  const cachedInputTokens = body.usage.prompt_tokens_details?.cached_tokens ?? 0;
  const usage = {
    inputTokens: body.usage.prompt_tokens,
    outputTokens: body.usage.completion_tokens,
    cachedInputTokens,
    costUsd: computeCostUsd(BRIEFING_MODEL_SPEC, {
      inputTokens: body.usage.prompt_tokens,
      outputTokens: body.usage.completion_tokens,
      cachedInputTokens,
    }),
  };
  return { briefing: { summary: parsed.summary ?? "", actionItems: parsed.actionItems ?? [] }, usage };
}
