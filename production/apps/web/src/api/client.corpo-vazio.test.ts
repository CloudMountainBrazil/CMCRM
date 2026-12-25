import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGet } from "./client.js";

afterEach(() => vi.unstubAllGlobals());

describe("resposta sem corpo", () => {
  // A API devolve `null` como 200 com corpo vazio (ex.: heartbeat do CMSaaS que nunca rodou).
  it("200 com corpo vazio vira null, sem erro", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 200 })));
    await expect(apiGet("/platform-operations/status")).resolves.toBeNull();
  });
});
