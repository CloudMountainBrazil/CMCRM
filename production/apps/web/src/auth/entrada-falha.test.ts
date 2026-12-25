import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/base-url.js", () => ({ API_BASE_URL: "/api" }));

import { consultarEntradaUnica } from "./sessao.js";

/** A consulta do modo falhava uma vez e o botão do CMIaM sumia: a pessoa ficava sem entrar. */
describe("sessao: consulta do login único que falha", () => {
  afterEach(() => vi.unstubAllGlobals());

  const sequencia = (...passos: Array<() => Promise<Response>>) => {
    const fetch = vi.fn(() => passos[Math.min(fetch.mock.calls.length, passos.length) - 1]!());
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const rede = () => Promise.reject(new Error("rede"));
  const erro503 = () => Promise.resolve(new Response("", { status: 503 }));
  const disponivel = () => Promise.resolve(new Response(JSON.stringify({ mode: "available" })));

  it("tenta de novo sozinha e devolve o modo quando o servidor volta", async () => {
    const fetch = sequencia(rede, erro503, disponivel);
    expect(await consultarEntradaUnica([0, 0])).toEqual({ mode: "redirect" });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("continuando a falhar, diz o que houve", async () => {
    sequencia(erro503);
    expect(await consultarEntradaUnica([0, 0])).toEqual({
      mode: "falhou",
      motivo: "o servidor respondeu com erro 503",
    });
    sequencia(rede);
    expect(await consultarEntradaUnica([0, 0])).toEqual({
      mode: "falhou",
      motivo: "não houve resposta do servidor",
    });
  });
});
