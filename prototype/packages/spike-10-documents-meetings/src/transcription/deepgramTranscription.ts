import type { ModelCallUsage, TranscriptionProvider } from "../ports.js";
import { deepgramEstimatedCostUsd } from "../documents/cost.js";

// Provider DEFAULT decidido (doc 07 decisão #4: custo/latência/diarização nativa). Escrito e
// tipa corretamente contra a API real documentada da Deepgram (`listen/v1` REST, `diarize=true`,
// modelo `nova-3`) — SEM teste real: nenhuma credencial Deepgram existe em nenhum lugar do
// ecossistema (cmcrm-dev-01, home-comercial-01, saasmanager-01, checado 05/08/2026, mesma
// checagem dos Spikes 7/8/9). Adiado para o mesmo lote de testes consolidado ao final do Gate E.
export function createDeepgramTranscription(apiKey: string): TranscriptionProvider {
  return {
    id: "deepgram:nova-3",

    async transcribe(audio: { mimeType: string; base64Data: string }): Promise<{ text: string; usage: ModelCallUsage }> {
      const buffer = Buffer.from(audio.base64Data, "base64");
      const url = "https://api.deepgram.com/v1/listen?model=nova-3&diarize=true&smart_format=true";
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Token ${apiKey}`,
          "content-type": audio.mimeType,
        },
        body: buffer,
      });
      if (!response.ok) {
        throw new Error(`Deepgram falhou: ${response.status} ${await response.text()}`);
      }
      const body = (await response.json()) as {
        metadata: { duration: number };
        results: { channels: Array<{ alternatives: Array<{ transcript: string }> }> };
      };
      const text = body.results.channels[0]?.alternatives[0]?.transcript ?? "";
      const costUsd = deepgramEstimatedCostUsd(body.metadata.duration);
      return { text, usage: { inputTokens: 0, outputTokens: 0, costUsd } };
    },
  };
}
