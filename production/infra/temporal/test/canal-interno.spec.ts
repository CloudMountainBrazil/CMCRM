import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { checarCanalInterno } from "../src/ai/autonomy-api-client.js";

describe("canal worker→API: a prova que a tela mostra ao administrador", () => {
  const SEGREDO = "s".repeat(48);
  const servidor = createServer((req, res) => {
    const ok =
      req.url === "/api/ai/autonomy/internal/ping" &&
      req.headers["x-cmcrm-worker-secret"] === SEGREDO;
    res.writeHead(ok ? 204 : 401).end();
  });
  let base = "";

  beforeAll(async () => {
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  });
  afterAll(() => void servidor.close());
  afterEach(() => vi.unstubAllEnvs());

  async function checar(url: string, segredo: string) {
    vi.stubEnv("CMCRM_INTERNAL_API_URL", url);
    vi.stubEnv("CMCRM_WORKER_API_SECRET", segredo);
    return checarCanalInterno();
  }

  it("sem configuração: fora, com texto sem nome de variável", async () => {
    const r = await checar("", "");
    expect(r.status).toBe("down");
    expect(r.detail).toContain("não está configurado");
    expect(r.detail).not.toContain("CMCRM_");
  });
  it("segredo igual: no ar", async () => {
    expect((await checar(base, SEGREDO)).status).toBe("operational");
  });
  it("segredo diferente: fora, e diz que a chave difere", async () => {
    const r = await checar(base, "x".repeat(48));
    expect(r.status).toBe("down");
    expect(r.detail).toContain("diferente");
  });
  it("API inalcançável: fora", async () => {
    expect((await checar("http://127.0.0.1:1", SEGREDO)).detail).toContain("alcançar");
  });
});
