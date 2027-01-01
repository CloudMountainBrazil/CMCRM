import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../shell/theme.js", () => ({ initTheme: vi.fn() }));
const anteciparMeuDia = vi.fn();
vi.mock("./today/preCarga.js", () => ({
  anteciparMeuDia: () => anteciparMeuDia(),
  preCarregarCodigoDoMeuDia: vi.fn(),
}));
vi.mock("../api/platform-operations.js", () => ({
  getMarcaPublica: () => Promise.resolve({ temMarca: false }),
}));

// Função simples, pelo mesmo motivo do LoginPage.test: `vi.fn` anexaria um `.then` sem `catch`.
let urlNoPost: string | null;
let corpoNoPost: unknown;
let resultado: () => Promise<{ mustChangePassword: boolean }>;
vi.mock("../auth/sessao.js", () => ({
  destinoDepoisDeEntrar: () => "/app",
  entrarPeloCmiam: (corpo: unknown) => {
    urlNoPost = window.location.pathname + window.location.search;
    corpoNoPost = corpo;
    return resultado();
  },
}));

import { RetornoCmiamPage } from "./RetornoCmiamPage";

describe("RetornoCmiamPage (retorno do login único)", () => {
  beforeEach(() => {
    navigate.mockReset();
    anteciparMeuDia.mockReset();
    urlNoPost = null;
    corpoNoPost = null;
    resultado = () => Promise.resolve({ mustChangePassword: false });
  });

  it("limpa a URL ANTES do POST, envia code/state/iss e entra em /app", async () => {
    window.history.replaceState(
      null,
      "",
      "/auth/cmiam/retorno?code=c1&state=s1&iss=https%3A%2F%2Fiam",
    );
    const { unmount, container } = render(<RetornoCmiamPage />);
    expect(container.querySelector("video")).toBeNull();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/app" }));
    expect(urlNoPost).toBe("/auth/cmiam/retorno");
    expect(corpoNoPost).toEqual({ code: "c1", state: "s1", iss: "https://iam" });
    expect(anteciparMeuDia).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
    expect(document.head.querySelector('meta[name="referrer"]')?.getAttribute("content")).toBe(
      "no-referrer",
    );
    unmount();
    expect(document.head.querySelector('meta[name="referrer"]')).toBeNull();
  });

  it("troca obrigatória de senha vai para /senha", async () => {
    resultado = () => Promise.resolve({ mustChangePassword: true });
    window.history.replaceState(null, "", "/auth/cmiam/retorno?code=c&state=s&iss=i");
    render(<RetornoCmiamPage />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/senha" }));
    expect(anteciparMeuDia).not.toHaveBeenCalled();
  });

  it("recusa do servidor: volta ao login com erro genérico, URL já limpa", async () => {
    resultado = () => Promise.reject(new Error("invalid_state"));
    window.history.replaceState(null, "", "/auth/cmiam/retorno?code=c&state=s&iss=i");
    render(<RetornoCmiamPage />);
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: "/login", search: { erro: "cmiam" } }),
    );
    expect(window.location.search).toBe("");
  });

  it("parâmetro ausente: nem chama o POST", async () => {
    window.history.replaceState(null, "", "/auth/cmiam/retorno?code=c");
    render(<RetornoCmiamPage />);
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: "/login", search: { erro: "cmiam" } }),
    );
    expect(corpoNoPost).toBeNull();
  });
});
