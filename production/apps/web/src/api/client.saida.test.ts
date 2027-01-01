import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGet } from "./client.js";

const sessao = vi.hoisted(() => ({
  epoca: 0,
  esquecer: vi.fn(),
  liberar: (() => {}) as () => void,
}));

vi.mock("../auth/sessao.js", () => ({
  getActiveUser: () => new Promise((r) => (sessao.liberar = () => r(null))),
  esquecerSessao: sessao.esquecer,
  epocaDaSessao: () => sessao.epoca,
  CODIGO_CONTA_DESATIVADA: "ACCOUNT_DISABLED",
  registrarContaDesativada: vi.fn(),
  registrarSessaoVencida: vi.fn(),
  registrarEnvioPerdido: vi.fn(),
}));

describe("client: sair enquanto o token é obtido", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a recusa do pedido da sessão encerrada não derruba nem redireciona a seguinte", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/app/today", assign } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    const pedido = apiGet("/companies");
    sessao.epoca += 1;
    sessao.liberar();
    await expect(pedido).rejects.toMatchObject({ status: 401 });
    expect(sessao.esquecer).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});
