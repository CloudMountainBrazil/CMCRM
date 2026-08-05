// Prova "SSE" (doc 06 §22). Nem openapi-typescript nem openapi-fetch geram parsing de
// Server-Sent Events (ver src/sse.ts) — este script prova o leitor escrito à mão, contra um
// servidor HTTP local que emite frames SSE reais (mesmos headers do endpoint real
// commercial-assistant-ai/server/routes/systemUpdates.ts GET /admin/system-updates/stream:
// Content-Type text/event-stream, Cache-Control no-cache, Connection keep-alive). Não testado
// contra o endpoint real porque exige sessão humana autenticada (requirePermission), não uma
// API key de instalação — fora do que este spike pode alcançar sem uma sessão de teste.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readSse } from "../src/sse.js";

async function main() {
  const server = createServer((_req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    });
    res.write('event: progress\ndata: {"step":1,"total":3}\n\n');
    res.write('event: progress\ndata: {"step":2,"total":3}\n\n');
    res.write('event: done\ndata: {"step":3,"total":3}\n\n');
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const response = await fetch(`http://127.0.0.1:${port}/stream`);
    const events = [];
    for await (const event of readSse(response)) events.push(event);

    console.log(`[prove-sse] eventos recebidos: ${JSON.stringify(events)}`);
    if (events.length !== 3) throw new Error(`esperado 3 eventos, recebido ${events.length}`);
    if (events[0]?.event !== "progress" || events[2]?.event !== "done") {
      throw new Error("nomes de evento não bateram");
    }
    const last = JSON.parse(events[2]!.data);
    if (last.step !== 3) throw new Error("dado do último evento incorreto");
    console.log("[prove-sse] OK — 3 frames SSE reais parseados corretamente (servidor local, gap do codegen documentado)");
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error("[prove-sse] FALHOU:", err);
  process.exit(1);
});
