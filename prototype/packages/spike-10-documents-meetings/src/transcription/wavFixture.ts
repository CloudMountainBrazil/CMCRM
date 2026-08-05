// Gera um WAV PCM 16-bit mono válido em Node puro (sem ffmpeg/sox/TTS, indisponíveis neste
// host) — uma onda senoidal simples. Prova o mecanismo real de chamada/parsing/custo do
// TranscriptionProvider; NÃO é fala real, então o texto transcrito não terá conteúdo
// semântico significativo (documentado explicitamente no ADR — este teste prova o transporte,
// não a qualidade de reconhecimento de fala).
export function generateSineWaveWav(options: { durationSeconds: number; frequencyHz?: number; sampleRate?: number }): Buffer {
  const sampleRate = options.sampleRate ?? 16_000;
  const frequencyHz = options.frequencyHz ?? 440;
  const numSamples = Math.floor(options.durationSeconds * sampleRate);
  const dataSize = numSamples * 2; // 16-bit mono

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);

  const data = Buffer.alloc(dataSize);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate) * 0.5 * 32767;
    data.writeInt16LE(Math.round(sample), i * 2);
  }

  return Buffer.concat([header, data]);
}
