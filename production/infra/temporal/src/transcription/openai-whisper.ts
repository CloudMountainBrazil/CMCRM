export interface TranscriptionUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const OPENAI_TRANSCRIPTION_PRICING_PER_MINUTE: Record<string, number> = { "whisper-1": 0.006 };

export function transcriptionCostUsd(model: string, audioDurationSeconds: number): number {
  const pricePerMinute = OPENAI_TRANSCRIPTION_PRICING_PER_MINUTE[model] ?? 0.006;
  return Math.round((audioDurationSeconds / 60) * pricePerMinute * 1_000_000) / 1_000_000;
}

/**
 * Porta quase literal de `prototype/packages/spike-10-documents-meetings/src/transcription/
 * openaiWhisperTranscription.ts` (ADR 0010 §4.7) — mecanismo REAL (chamada HTTP real,
 * autenticação real, parsing real, custo real) de transcrição, mas NÃO é o provider default
 * decidido (Deepgram Nova-3, doc 07 decisão #4) nem faz diarização — Deepgram segue sem
 * credencial real (reconfirmado nesta fase, ADR 0010 §5). Usado como o TranscriptionProvider
 * REAL efetivamente ligado ao pipeline de produção desta fase enquanto a credencial Deepgram
 * não existir (decisão registrada doc 10 §6, mesmo padrão de "usar o real disponível, nunca
 * mockar", doc 00 §5 regra 7).
 */
export async function transcribeWithOpenAiWhisper(apiKey: string, audio: Buffer, mimeType: string): Promise<{ text: string; durationSeconds: number; usage: TranscriptionUsage }> {
  const form = new FormData();
  const extension = mimeType === "audio/wav" ? "wav" : "bin";
  form.append("file", new Blob([audio], { type: mimeType }), `audio.${extension}`);
  form.append("model", "whisper-1");
  form.append("response_format", "verbose_json");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!response.ok) {
    throw new Error(`OpenAI transcription falhou: ${response.status} ${await response.text()}`);
  }
  const body = (await response.json()) as { text: string; duration?: number };
  const durationSeconds = body.duration ?? 0;
  const costUsd = transcriptionCostUsd("whisper-1", durationSeconds);
  return { text: body.text, durationSeconds, usage: { inputTokens: 0, outputTokens: 0, costUsd } };
}
