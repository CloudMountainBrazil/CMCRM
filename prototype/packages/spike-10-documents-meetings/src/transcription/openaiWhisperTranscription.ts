import type { ModelCallUsage, TranscriptionProvider } from "../ports.js";
import { transcriptionCostUsd } from "../documents/cost.js";

// Adapter REAL, mas que NÃO é o provider default decidido (Deepgram Nova-3, doc 07 decisão #4).
// Reaproveita a credencial OpenAI já validada no Spike 5 para provar de ponta a ponta o
// MECANISMO do TranscriptionProvider (chamada real, autenticação real, parsing real, custo
// real) contra a API de transcrição da OpenAI (`whisper-1`) — a única API de fala-para-texto
// para a qual já existe credencial no ecossistema. NÃO faz diarização (a API da OpenAI não
// suporta) — o requisito de diarização (jornada 14) continua exclusivamente pendente do
// Deepgram real, ver ADR 0010 §5.
export function createOpenAiWhisperTranscription(apiKey: string): TranscriptionProvider {
  return {
    id: "openai:whisper-1",

    async transcribe(audio: { mimeType: string; base64Data: string }): Promise<{ text: string; usage: ModelCallUsage }> {
      const buffer = Buffer.from(audio.base64Data, "base64");
      const form = new FormData();
      const extension = audio.mimeType === "audio/wav" ? "wav" : "bin";
      form.append("file", new Blob([buffer], { type: audio.mimeType }), `audio.${extension}`);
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
      return { text: body.text, usage: { inputTokens: 0, outputTokens: 0, costUsd } };
    },
  };
}
