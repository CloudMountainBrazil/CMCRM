import { describe, it, expect } from "vitest";
import { EICAR_TEST_STRING, eicarBuffer } from "../src/scan/eicar.js";
import { generateSineWaveWav } from "../src/transcription/wavFixture.js";

describe("EICAR (string publica padrao de teste de antivirus)", () => {
  it("gera o buffer exato da string EICAR padrao", () => {
    const buffer = eicarBuffer();
    expect(buffer.toString("ascii")).toBe(EICAR_TEST_STRING);
    expect(buffer.toString("ascii")).toContain("EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
  });
});

describe("generateSineWaveWav (fixture de audio real, sem ffmpeg/TTS)", () => {
  it("gera um cabecalho WAV valido (RIFF/WAVE/fmt/data) com tamanho coerente", () => {
    const wav = generateSineWaveWav({ durationSeconds: 1, sampleRate: 16_000 });
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wav.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(wav.subarray(12, 16).toString("ascii")).toBe("fmt ");
    expect(wav.subarray(36, 40).toString("ascii")).toBe("data");
    // 16kHz * 1s * 16bit(2 bytes) mono + cabecalho de 44 bytes
    expect(wav.length).toBe(44 + 16_000 * 2);
  });

  it("amostras variam (nao e so silencio) - onda senoidal de verdade", () => {
    const wav = generateSineWaveWav({ durationSeconds: 0.1, sampleRate: 8000, frequencyHz: 440 });
    const samples = wav.subarray(44);
    const values = new Set<number>();
    for (let i = 0; i < samples.length; i += 2) {
      values.add(samples.readInt16LE(i));
    }
    expect(values.size).toBeGreaterThan(10);
  });
});
