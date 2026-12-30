// Porta quase literal de `o spike de documentos e reuniões do Gate E/src/storage/mime.ts`
// (ADR 0010 §4.1) — MIME real por magic bytes (doc 06 §12.3), nunca confiar em extensão de
// arquivo ou Content-Type declarado pelo cliente, ambos triviais de forjar.

const SIGNATURES: Array<{ mimeType: string; bytes: number[]; offset?: number }> = [
  { mimeType: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { mimeType: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mimeType: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mimeType: "image/webp", bytes: [0x57, 0x45, 0x42, 0x50], offset: 8 }, // "WEBP" após "RIFF????"
  { mimeType: "audio/wav", bytes: [0x57, 0x41, 0x56, 0x45], offset: 8 }, // "WAVE" após "RIFF????"
];

export function detectMimeType(data: Buffer): string {
  for (const sig of SIGNATURES) {
    const offset = sig.offset ?? 0;
    if (data.length < offset + sig.bytes.length) continue;
    let match = true;
    for (let i = 0; i < sig.bytes.length; i++) {
      if (data[offset + i] !== sig.bytes[i]) {
        match = false;
        break;
      }
    }
    if (match) return sig.mimeType;
  }
  const sample = data.subarray(0, 512);
  const isPrintableText = sample.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126) || b >= 128);
  return isPrintableText ? "text/plain" : "application/octet-stream";
}
