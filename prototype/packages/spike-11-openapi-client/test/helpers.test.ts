import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { signHeartbeatBody } from "../src/cmsaasGovernanceClient.js";
import { paginateByCursor, type CursorPage } from "../src/pagination.js";
import { readSse } from "../src/sse.js";

describe("signHeartbeatBody", () => {
  it("produz o mesmo HMAC-SHA256 hex que o middleware real (apiKeyAuth.ts) calcularia", () => {
    const apiKey = "chave-de-teste";
    const body = '{"logs":[]}';
    const expected = createHmac("sha256", apiKey).update(body).digest("hex");
    expect(signHeartbeatBody(apiKey, body)).toBe(expected);
  });

  it("é sensível a qualquer byte do corpo (rejeitaria tampering, mesma lógica do timingSafeEqual real)", () => {
    const apiKey = "chave-de-teste";
    expect(signHeartbeatBody(apiKey, "a")).not.toBe(signHeartbeatBody(apiKey, "b"));
  });
});

describe("paginateByCursor", () => {
  it("percorre todas as páginas até next_cursor null", async () => {
    const pages: Record<string, CursorPage<number>> = {
      "": { items: [1, 2], next_cursor: "p2" },
      p2: { items: [3, 4], next_cursor: "p3" },
      p3: { items: [5], next_cursor: null },
    };
    const fetchPage = async (cursor: string | undefined) => pages[cursor ?? ""]!;
    const collected: number[] = [];
    for await (const item of paginateByCursor(fetchPage)) collected.push(item);
    expect(collected).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("readSse", () => {
  it("parseia múltiplos frames event/data separados por linha em branco", async () => {
    const body = 'event: progress\ndata: {"a":1}\n\nevent: done\ndata: {"a":2}\n\n';
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    });
    const response = new Response(stream);
    const events = [];
    for await (const event of readSse(response)) events.push(event);
    expect(events).toEqual([
      { event: "progress", data: '{"a":1}' },
      { event: "done", data: '{"a":2}' },
    ]);
  });

  it("junta frames que chegam picotados entre chamadas de read()", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("event: pro"));
        controller.enqueue(new TextEncoder().encode('gress\ndata: {"a":1}\n\n'));
        controller.close();
      },
    });
    const response = new Response(stream);
    const events = [];
    for await (const event of readSse(response)) events.push(event);
    expect(events).toEqual([{ event: "progress", data: '{"a":1}' }]);
  });
});
