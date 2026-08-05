import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ModelCallUsage, TranscriptionProvider } from "../ports.js";

const execFileAsync = promisify(execFile);

// Caminho de instalação dedicada com exigência de residência de dados (doc 07 decisão #4):
// whisper.cpp/faster-whisper self-hosted, sem chamada de rede nenhuma. Escrito contra o CLI real
// do whisper.cpp (`main -m <model> -f <wav> -oj`, saída JSON) — SEM teste real: nenhum
// binário/modelo baixado neste host (não é bloqueio de credencial, é ausência de instalação
// local, fora do escopo deste spike de scaffold). Custo é zero por chamada (self-hosted), custo
// real é infraestrutura (CPU/GPU dedicada), não medido aqui.
export function createWhisperSelfHostedTranscription(binaryPath: string, modelPath: string): TranscriptionProvider {
  return {
    id: "whisper-self-hosted",

    async transcribe(audio: { mimeType: string; base64Data: string }): Promise<{ text: string; usage: ModelCallUsage }> {
      const buffer = Buffer.from(audio.base64Data, "base64");
      const tmpDir = await mkdtemp(join(tmpdir(), "cmcrm-spike10-whisper-"));
      const wavPath = join(tmpDir, "audio.wav");
      try {
        await writeFile(wavPath, buffer);
        const { stdout } = await execFileAsync(binaryPath, ["-m", modelPath, "-f", wavPath, "-oj", "-of", join(tmpDir, "out")]);
        return { text: stdout.trim(), usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } };
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    },
  };
}
