import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/base-url.js", () => ({ API_BASE_URL: "/api" }));

import {
  consultarEntradaUnica,
  getActiveUser,
  iniciarEntradaUnica,
  signOut,
  usuarioDaSessao,
} from "./sessao.js";

const sessao = {
  access_token: "acc",
  refresh_token: "ref",
  expira_em: Date.now() + 3_600_000,
  usuario: { id: "u", email: "a@b.co", name: "A", role: "r", organizationId: "o" },
};

describe("sessao: login único", () => {
  beforeEach(() => window.sessionStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("signOut apaga a sessão local ANTES de qualquer rede e avisa cmiam/logout", async () => {
    window.sessionStorage.setItem("cmcrm.sessao", JSON.stringify(sessao));
    const chamadas: Array<{ url: string; localAntes: boolean }> = [];
    vi.stubGlobal("fetch", (url: string) => {
      chamadas.push({ url, localAntes: usuarioDaSessao() === null });
      return Promise.resolve(
        new Response(null, { status: url.endsWith("cmiam/logout") ? 204 : 200 }),
      );
    });
    await signOut();
    expect(chamadas.map((c) => c.url)).toEqual(["/api/auth/cmiam/logout", "/api/auth/logout"]);
    expect(chamadas.every((c) => c.localAntes)).toBe(true);
  });

  it("signOut ignora falha do cmiam/logout e ainda chama /auth/logout", async () => {
    window.sessionStorage.setItem("cmcrm.sessao", JSON.stringify(sessao));
    const urls: string[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      urls.push(url);
      return url.endsWith("cmiam/logout")
        ? Promise.reject(new Error("rede"))
        : Promise.resolve(new Response(null));
    });
    await expect(signOut()).resolves.toBeUndefined();
    expect(urls).toContain("/api/auth/logout");
    expect(usuarioDaSessao()).toBeNull();
  });

  it("modo: 404 vira null; available/contingency/unavailable passam; só GET /modo, nunca /start", async () => {
    const urls: string[] = [];
    const responder = (status: number, corpo?: unknown) =>
      vi.stubGlobal("fetch", (url: string) => {
        urls.push(url);
        return Promise.resolve(new Response(JSON.stringify(corpo ?? {}), { status }));
      });
    responder(404);
    expect(await consultarEntradaUnica()).toBeNull();
    responder(200, { mode: "available" });
    expect(await consultarEntradaUnica()).toEqual({ mode: "redirect" });
    responder(200, { mode: "contingency" });
    expect(await consultarEntradaUnica()).toEqual({ mode: "contingency" });
    responder(200, { mode: "unavailable" });
    expect(await consultarEntradaUnica()).toEqual({ mode: "unavailable" });
    responder(200, { mode: "outra" });
    expect(await consultarEntradaUnica()).toBeNull();
    expect(urls.every((u) => u.endsWith("/auth/cmiam/modo"))).toBe(true);
  });

  it("start (clique): redirect com url http(s), contingency/unavailable passam; url não-http e 404 viram null", async () => {
    const responder = (status: number, corpo?: unknown) =>
      vi.stubGlobal("fetch", () =>
        Promise.resolve(new Response(JSON.stringify(corpo ?? {}), { status })),
      );
    responder(404);
    expect(await iniciarEntradaUnica()).toBeNull();
    responder(200, { mode: "redirect", url: "https://iam/x" });
    expect(await iniciarEntradaUnica()).toEqual({ mode: "redirect", url: "https://iam/x" });
    responder(200, { mode: "contingency" });
    expect(await iniciarEntradaUnica()).toEqual({ mode: "contingency" });
    responder(200, { mode: "redirect", url: "javascript:alert(1)" });
    expect(await iniciarEntradaUnica()).toBeNull();
  });
});

describe("sessao: renovação em curso na hora de sair", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a resposta atrasada não regrava a sessão", async () => {
    window.sessionStorage.setItem("cmcrm.sessao", JSON.stringify({ ...sessao, expira_em: 0 }));
    let responder: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", (url: string) =>
      url.endsWith("/auth/refresh")
        ? new Promise<Response>((r) => (responder = r))
        : Promise.resolve(new Response(null)),
    );
    const renovando = getActiveUser();
    await signOut();
    responder(new Response(JSON.stringify({ accessToken: "n", refreshToken: "n", expiresIn: 60 })));
    expect(await renovando).toBeNull();
    expect(usuarioDaSessao()).toBeNull();
  });
});
