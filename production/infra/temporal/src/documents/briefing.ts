export interface BriefingUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

// gpt-4o-mini: mesmo modelo default já usado/precificado em `spike-05-ai-runtime/src/
// providers/pricing.ts` (ADR 0005) — reaproveitado aqui para uma chamada real e específica
// deste módulo (não o `ai-agents` genérico da Fase 10, que ainda não existe em produção),
// mesmo padrão de "integração externa atrás de adapter dentro do módulo dono" já usado por
// embeddings/transcrição nesta fase.
const PRICING_PER_1M = { input: 0.15, output: 0.6 };

function briefingCostUsd(inputTokens: number, outputTokens: number): number {
  return Math.round(((inputTokens / 1_000_000) * PRICING_PER_1M.input + (outputTokens / 1_000_000) * PRICING_PER_1M.output) * 1_000_000) / 1_000_000;
}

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
      model: "gpt-4o-mini",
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
    usage: { prompt_tokens: number; completion_tokens: number };
  };
  const raw = body.choices[0]?.message.content ?? "{}";
  let parsed: { summary?: string; actionItems?: string[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = { summary: raw, actionItems: [] };
  }
  const usage = {
    inputTokens: body.usage.prompt_tokens,
    outputTokens: body.usage.completion_tokens,
    costUsd: briefingCostUsd(body.usage.prompt_tokens, body.usage.completion_tokens),
  };
  return { briefing: { summary: parsed.summary ?? "", actionItems: parsed.actionItems ?? [] }, usage };
}
