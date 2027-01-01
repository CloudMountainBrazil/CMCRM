import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth/sessao.js", () => ({
  getActiveUser: () => Promise.resolve(null),
  epocaDaSessao: () => 0,
  esquecerSessao: vi.fn(),
  registrarContaDesativada: vi.fn(),
  registrarSessaoVencida: vi.fn(),
  registrarEnvioPerdido: vi.fn(),
  CODIGO_CONTA_DESATIVADA: "ACCOUNT_DISABLED",
}));

import { apiPost } from "../api/client.js";
import { ShellDataContext } from "./ShellDataContext.js";
import { useShellData } from "./useSession.js";

function Pagina() {
  useShellData();
  return null;
}
function Casca() {
  const shell = useShellData();
  return (
    <ShellDataContext.Provider value={shell}>
      <Pagina />
    </ShellDataContext.Provider>
  );
}

describe("casca compartilhada", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a página não busca de novo; uma gravação faz a casca reler", async () => {
    const fetch = vi.fn((url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            url.endsWith("/session")
              ? { user: null }
              : url.endsWith("/organizations/me")
                ? {}
                : url.endsWith("/integrations/catalog")
                  ? { unlocked: {} }
                  : [],
          ),
        ),
      ),
    );
    vi.stubGlobal("fetch", fetch);
    const sessoes = () => fetch.mock.calls.filter(([url]) => url.endsWith("/session")).length;
    render(<Casca />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(7));
    await apiPost("/qualquer", {});
    await waitFor(() => expect(sessoes()).toBe(2));
  });
});
