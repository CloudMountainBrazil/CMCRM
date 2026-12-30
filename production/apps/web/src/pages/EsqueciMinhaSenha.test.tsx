import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { consultar, pedir } = vi.hoisted(() => ({ consultar: vi.fn(), pedir: vi.fn() }));
vi.mock("../api/recuperacao.js", () => ({
  consultarRecuperacao: consultar,
  pedirRecuperacao: pedir,
}));

const { EsqueciMinhaSenha } = await import("./EsqueciMinhaSenha.js");

describe("Esqueci minha senha (R1-06)", () => {
  beforeEach(() => {
    consultar.mockReset();
    pedir.mockReset().mockResolvedValue(undefined);
  });

  it("sem servidor de envio, mostra o caminho pelo administrador e nenhum botão", async () => {
    consultar.mockResolvedValue(false);
    render(<EsqueciMinhaSenha emailDigitado="" />);
    await waitFor(() => expect(consultar).toHaveBeenCalled());
    expect(screen.getByText(/senha temporária/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("com servidor de envio, pede o link num diálogo e responde sem dizer se a conta existe", async () => {
    consultar.mockResolvedValue(true);
    render(<EsqueciMinhaSenha emailDigitado="ana@exemplo.test" />);
    await userEvent.click(await screen.findByRole("button", { name: "Esqueci minha senha" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Enviar o link" }));
    expect(pedir).toHaveBeenCalledWith("ana@exemplo.test");
    expect(await screen.findByRole("status")).toHaveTextContent("Se houver uma conta ativa");
  });
});
