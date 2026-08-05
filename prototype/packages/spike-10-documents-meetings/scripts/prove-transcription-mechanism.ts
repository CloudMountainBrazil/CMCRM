import "dotenv/config";
import { generateSineWaveWav } from "../src/transcription/wavFixture.js";
import { createOpenAiWhisperTranscription } from "../src/transcription/openaiWhisperTranscription.js";

// Prova o MECANISMO real de TranscriptionProvider (chamada/autenticacao/parsing/custo) contra a
// API da OpenAI, reaproveitando a credencial do Spike 5. NAO substitui a validacao real do
// Deepgram (default decidido) nem prova diarizacao - ver ADR 0010 SS5.
async function main() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error("[prove-transcription] OPENAI_API_KEY ausente - copie de spike-05-ai-runtime/.env");
    process.exit(1);
  }
  const wav = generateSineWaveWav({ durationSeconds: 2, frequencyHz: 440 });
  const provider = createOpenAiWhisperTranscription(apiKey);
  const result = await provider.transcribe({ mimeType: "audio/wav", base64Data: wav.toString("base64") });
  console.log("[prove-transcription] texto transcrito (onda senoidal, sem fala real, esperado vazio/ruido):", JSON.stringify(result.text));
  console.log("[prove-transcription] usage real:", result.usage);
  console.log("[prove-transcription] mecanismo provado: chamada HTTP real, autenticacao real, parsing real, custo real.");
  console.log("[prove-transcription] NAO prova diarizacao (Deepgram, pendente de credencial) nem provider default.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
