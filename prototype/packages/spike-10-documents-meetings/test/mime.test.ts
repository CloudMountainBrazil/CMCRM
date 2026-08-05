import { describe, it, expect } from "vitest";
import { detectMimeType } from "../src/storage/mime.js";

describe("detectMimeType", () => {
  it("detecta PDF por magic bytes, ignorando qualquer extensao/Content-Type", () => {
    const data = Buffer.from("%PDF-1.4 resto do arquivo", "latin1");
    expect(detectMimeType(data)).toBe("application/pdf");
  });

  it("detecta PNG por magic bytes", () => {
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    expect(detectMimeType(data)).toBe("image/png");
  });

  it("detecta JPEG por magic bytes", () => {
    const data = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(detectMimeType(data)).toBe("image/jpeg");
  });

  it("detecta WAV por magic bytes (RIFF....WAVE)", () => {
    const header = Buffer.alloc(12);
    header.write("RIFF", 0, "ascii");
    header.writeUInt32LE(100, 4);
    header.write("WAVE", 8, "ascii");
    expect(detectMimeType(header)).toBe("audio/wav");
  });

  it("cai para text/plain quando o conteudo e todo imprimivel", () => {
    expect(detectMimeType(Buffer.from("so texto simples aqui", "ascii"))).toBe("text/plain");
  });

  it("cai para octet-stream quando nao reconhece nem e texto imprimivel", () => {
    const data = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]);
    expect(detectMimeType(data)).toBe("application/octet-stream");
  });

  it("nao confia em uma extensao .pdf forjada sem os magic bytes reais", () => {
    const fakeData = Buffer.from("isto nao e um pdf de verdade, so tem nome de pdf", "ascii");
    expect(detectMimeType(fakeData)).not.toBe("application/pdf");
  });
});
