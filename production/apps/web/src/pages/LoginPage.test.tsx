import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// Função simples (não `vi.fn`): o espião do vitest anexa um `.then` sem `catch` ao retorno e
// transformaria a recusa simulada em rejeição não tratada.
type Entrar = (email: string, senha: string) => Promise<{ mustChangePassword: boolean }>;
let entrar: Entrar;
vi.mock("../auth/sessao.js", () => ({
  entrar: (email: string, senha: string) => entrar(email, senha),
}));
vi.mock("../shell/theme.js", () => ({ initTheme: vi.fn() }));
vi.mock("../api/platform-operations.js", () => ({
  getMarcaPublica: () => Promise.resolve({ temMarca: false }),
}));

import { LoginPage } from "./LoginPage";

describe("LoginPage (padrão de login da casa)", () => {
  beforeEach(() => {
    entrar = () => new Promise(() => undefined);
  });

  it("mostra rótulos, placeholders e botão do padrão, sem título nem subtítulo", () => {
    render(<LoginPage />);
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
    fireEvent.change(screen.getByLabelText("E-mail Corporativo"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    recusar?.(new Error("E-mail ou senha inválidos"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("E-mail ou senha inválidos"),
    );
  });
});
