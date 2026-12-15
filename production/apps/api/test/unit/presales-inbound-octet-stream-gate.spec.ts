import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registrarPortaoOctetStream } from "../../src/modules/presales-inbound/octet-stream-pair-gate.js";

/** Piloto cloudflare (15/12/2026): o corpo octet-stream não pode ser lido sem chave de par válida. */
async function montar(veredito: unknown) {
  const verificar = vi.fn(async () => veredito as never);
  const app = Fastify();
  registrarPortaoOctetStream(app, { verificar });
  let corpoLido = false;
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: 1024 },
    (_r, body, done) => {
      corpoLido = true;
      done(null, body);
    },
  );
  app.put("/doc", async () => ({ ok: true }));
  app.get("/outra", async () => ({ ok: true }));
  return { app, verificar, lido: () => corpoLido };
}

describe("portão octet-stream", () => {
  it("sem chave válida: 401 do contrato e o parser nunca roda", async () => {
    const { app, lido } = await montar({
      ok: false,
      status: 401,
      error: "pair_key_required",
      message: "X-Pair-Key header required.",
    });
    const r = await app.inject({
      method: "PUT",
      url: "/doc",
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.alloc(512),
    });
    expect(r.statusCode).toBe(401);
    expect(r.json()).toEqual({
      error: "pair_key_required",
      message: "X-Pair-Key header required.",
    });
    expect(lido()).toBe(false);
  });

  it("chave válida: passa e o handler responde", async () => {
    const { app, verificar, lido } = await montar({ ok: true, pair: {} });
    const r = await app.inject({
      method: "PUT",
      url: "/doc",
      headers: { "content-type": "application/octet-stream", "x-pair-key": "k" },
      payload: Buffer.alloc(16),
    });
    expect(r.statusCode).toBe(200);
    expect(verificar).toHaveBeenCalledWith("k");
    expect(lido()).toBe(true);
  });

  it("outro content-type não consulta o verificador", async () => {
    const { app, verificar } = await montar({ ok: false, status: 401, error: "x", message: "y" });
    const r = await app.inject({ method: "GET", url: "/outra" });
    expect(r.statusCode).toBe(200);
    expect(verificar).not.toHaveBeenCalled();
  });
});
