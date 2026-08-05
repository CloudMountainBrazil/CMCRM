// Nem openapi-typescript nem openapi-fetch modelam Server-Sent Events — a spec OpenAPI só
// descreve o content-type ("text/event-stream") e o codegen para por aí; o parsing de frames
// (linhas "data:", separador \n\n) precisa de um leitor escrito à mão. Isso é um GAP real da
// ferramenta escolhida, não um detalhe de implementação — registrado explicitamente no ADR
// 0011 §6 (critério "SSE"). Modelado a partir do padrão real já usado em
// commercial-assistant-ai/server/routes/systemUpdates.ts (GET /admin/system-updates/stream:
// mesmo Content-Type/Cache-Control/Connection, EventSource com fallback de token via query
// param) — o CMCRM precisará do mesmo tipo de stream para status de job de IA (doc 09 §1,
// "todo estado de job é consultado via API/SSE").
export interface SseEvent {
  event?: string;
  data: string;
}

export async function* readSse(response: Response): AsyncGenerator<SseEvent> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const rawFrame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const frame = parseFrame(rawFrame);
        if (frame) yield frame;
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function parseFrame(raw: string): SseEvent | undefined {
  let event: string | undefined;
  const dataLines: string[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return undefined;
  return { event, data: dataLines.join("\n") };
}
