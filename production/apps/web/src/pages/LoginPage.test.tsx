import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// Função simples (não `vi.fn`): o espião do vitest anexa um `.then` sem `catch` ao retorno e
// transformaria a recusa simulada em rejeição não tratada.
type Entrar = (
  email: string,
  senha: string,
  codigo?: string,
) => Promise<{ mustChangePassword: boolean }>;
let entrar: Entrar;
let entradaUnica: () => Promise<unknown>;
let iniciar: () => Promise<unknown>;
const chamadas = { modo: 0, start: 0 };
let avisoGuardado: string | null = null;
vi.mock("../auth/sessao.js", () => ({
  consumirAvisoDeEntrada: () => {
    const aviso = avisoGuardado;
    avisoGuardado = null;
    return aviso;
  },
  entrar: (email: string, senha: string, codigo?: string) => entrar(email, senha, codigo),
  consultarEntradaUnica: () => {
    chamadas.modo += 1;
    return entradaUnica();
  },
  iniciarEntradaUnica: () => {
    chamadas.start += 1;
    return iniciar();
  },
}));
vi.mock("../shell/theme.js", () => ({ initTheme: vi.fn() }));
vi.mock("../api/platform-operations.js", () => ({
  getMarcaPublica: () => Promise.resolve({ temMarca: false }),
}));

import { LoginPage } from "./LoginPage";

describe("LoginPage (padrão de login da casa)", () => {
  beforeEach(() => {
    entrar = () => new Promise(() => undefined);
    entradaUnica = () => Promise.resolve(null);
    iniciar = () => Promise.resolve({ mode: "redirect", url: "https://iam.exemplo/oidc/auth?x=1" });
    chamadas.modo = 0;
    chamadas.start = 0;
    window.history.replaceState(null, "", "/");
    avisoGuardado = null;
  });

  it("A-NEW-04: aviso de conta desativada aparece na entrada, uma vez", () => {
    avisoGuardado = "Sua conta foi desativada. Fale com o administrador da sua empresa.";
    const { unmount } = render(<LoginPage />);
    expect(screen.getByText(/Sua conta foi desativada/)).toBeTruthy();
    unmount();
    render(<LoginPage />);
    expect(screen.queryByText(/Sua conta foi desativada/)).toBeNull();
  });

  it("mostra rótulos, placeholders e botão do padrão, sem título nem subtítulo", async () => {
    render(<LoginPage />);
    await screen.findByLabelText("Senha");
    expect(screen.getByLabelText("E-mail Corporativo")).toHaveProperty(
      "placeholder",
      "voce@empresa.com",
    );
    expect(screen.getByLabelText("Senha")).toHaveProperty("placeholder", "••••••••");
    expect(screen.getByRole("button", { name: "Entrar" })).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByText(/Esqueceu a senha\?/)).toBeTruthy();
  });

  it("mostra Autenticando... e desabilita o botão enquanto entra", async () => {
    let concluir: ((v: { mustChangePassword: boolean }) => void) | undefined;
    entrar = () => new Promise((resolve) => (concluir = resolve));
    render(<LoginPage />);
    await screen.findByLabelText("Senha");
    fireEvent.change(screen.getByLabelText("E-mail Corporativo"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    const botao = await screen.findByRole("button", { name: "Autenticando..." });
    expect(botao).toHaveProperty("disabled", true);
    concluir?.({ mustChangePassword: false });
  });

  it("mostra o aviso de erro (role=alert) com a mensagem do servidor", async () => {
    let recusar: ((e: Error) => void) | undefined;
    entrar = () => new Promise((_, reject) => (recusar = reject));
    render(<LoginPage />);
    await screen.findByLabelText("Senha");
    fireEvent.change(screen.getByLabelText("E-mail Corporativo"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    recusar?.(new Error("E-mail ou senha inválidos"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("E-mail ou senha inválidos"),
    );
  });

  it("sem CMIaM (404): o formulário de sempre, sem o botão do CMIaM", async () => {
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Entrar" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Entrar pelo CMIaM" })).toBeNull();
  });

  it("mode redirect: mostra o botão e navega para a url", async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, search: "", assign },
    });
    try {
      entradaUnica = () => Promise.resolve({ mode: "redirect" });
      render(<LoginPage />);
      // Montar a tela NÃO chama o /start (F11-C70): ele cria transação e grava cookie.
      const botao = await screen.findByRole("button", { name: "Entrar pelo CMIaM" });
      expect(chamadas.start).toBe(0);
      // Um clique = UMA chamada ao /start, e a navegação usa a URL dessa resposta.
      fireEvent.click(botao);
      fireEvent.click(botao);
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://iam.exemplo/oidc/auth?x=1"));
      expect(chamadas.start).toBe(1);
      expect(assign).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("CMIaM de pé: só o botão, sem e-mail nem senha do produto", async () => {
    entradaUnica = () => Promise.resolve({ mode: "redirect" });
    render(<LoginPage />);
    expect(await screen.findByRole("button", { name: "Entrar pelo CMIaM" })).toBeTruthy();
    expect(screen.queryByLabelText("Senha")).toBeNull();
    expect(screen.queryByLabelText("E-mail Corporativo")).toBeNull();
    expect(screen.queryByRole("button", { name: "Entrar" })).toBeNull();
  });

  it("janela de emergência aberta: o formulário de senha volta, com o aviso", async () => {
    entradaUnica = () => Promise.resolve({ mode: "redirect", emergencia: true });
    render(<LoginPage />);
    expect(await screen.findByText(/Janela de emergência aberta/)).toBeTruthy();
    expect(screen.getByLabelText("Senha")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Entrar pelo CMIaM" })).toBeTruthy();
  });

  it("sem administrador ainda: diz isso e a quem pedir, sem formulário de senha", async () => {
    entradaUnica = () => Promise.resolve({ mode: "redirect", aguardandoPrimeiroAdmin: true });
    render(<LoginPage />);
    expect(await screen.findByText(/Ninguém entrou ainda/)).toBeTruthy();
    expect(screen.getByText(/administrador do CMIaM/)).toBeTruthy();
    expect(screen.queryByLabelText("Senha")).toBeNull();
    expect(screen.getByRole("button", { name: "Entrar pelo CMIaM" })).toBeTruthy();
  });

  it("contingência: aviso e formulário; indisponível: aviso sem formulário", async () => {
    entradaUnica = () => Promise.resolve({ mode: "contingency" });
    const a = render(<LoginPage />);
    expect(await screen.findByText(/CMIaM está fora do ar/)).toBeTruthy();
    expect(screen.getByLabelText("Senha")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Entrar pelo CMIaM" })).toBeNull();
    a.unmount();
    entradaUnica = () => Promise.resolve({ mode: "unavailable" });
    render(<LoginPage />);
    expect(await screen.findByText(/indisponível no momento/)).toBeTruthy();
    expect(screen.queryByLabelText("Senha")).toBeNull();
    entradaUnica = () => Promise.resolve({ mode: "redirect", url: "" });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Entrar pelo CMIaM" })).toBeTruthy();
  });

  it("contingência: o campo do código aparece sempre, e o texto digitado segue para entrar()", async () => {
    entradaUnica = () => Promise.resolve({ mode: "contingency" });
    const recebidos: Array<string | undefined> = [];
    entrar = (_e, _s, codigo) => {
      recebidos.push(codigo);
      return new Promise(() => undefined);
    };
    render(<LoginPage />);
    const campo = await screen.findByLabelText("Código de contingência");
    fireEvent.change(screen.getByLabelText("E-mail Corporativo"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "x" } });
    fireEvent.change(campo, { target: { value: "CRM-AAAA-BBBB-CCCC-DDDD" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(recebidos).toEqual(["CRM-AAAA-BBBB-CCCC-DDDD"]));
  });

  it("fora da contingência (local, redirect, indisponível) não há campo de código", async () => {
    for (const modo of [null, { mode: "redirect" }, { mode: "unavailable" }]) {
      entradaUnica = () => Promise.resolve(modo);
      const r = render(<LoginPage />);
      await new Promise((ok) => setTimeout(ok, 0));
      expect(screen.queryByLabelText("Código de contingência")).toBeNull();
      r.unmount();
    }
  });

  it("volta do retorno com ?erro=cmiam: mensagem genérica em role=alert", () => {
    window.history.replaceState(null, "", "/login?erro=cmiam");
    render(<LoginPage />);
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível entrar pelo CMIaM");
  });

  it("consulta do CMIaM falhando mostra o que houve e Tentar de novo devolve o botão", async () => {
    entradaUnica = () =>
      Promise.resolve({ mode: "falhou", motivo: "o servidor respondeu com erro 503" });
    render(<LoginPage />);
    expect(await screen.findByText(/o servidor respondeu com erro 503/)).toBeTruthy();
    expect(screen.getByLabelText("Senha")).toBeTruthy();
    entradaUnica = () => Promise.resolve({ mode: "redirect" });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Entrar pelo CMIaM" })).toBeTruthy();
  });
});
