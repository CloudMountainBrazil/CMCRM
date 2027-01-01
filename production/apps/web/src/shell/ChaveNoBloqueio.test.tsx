import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({
  updateCmsaasCredential: vi.fn(),
  forceHeartbeat: vi.fn(),
  getPlatformOperationsStatus: vi.fn(),
}));
const sessao = vi.hoisted(() => ({ role: "org_admin" }));
vi.mock("../api/platform-operations.js", () => api);
vi.mock("../auth/sessao.js", () => ({ usuarioDaSessao: () => ({ role: sessao.role }) }));

const { AcessoSuspenso } = await import("../pages/AppShellLayout.js");

const campo = () => screen.queryByTestId("chave-no-bloqueio");

describe("Bloqueio Total: só o administrador grava a chave do CMSaaS", () => {
  beforeEach(() => {
    sessao.role = "org_admin";
    Object.values(api).forEach((f) => f.mockReset().mockResolvedValue({}));
  });

  it("quem não é administrador vê o aviso, sem campo", () => {
    sessao.role = "member";
    render(<AcessoSuspenso />);
    expect(screen.getByTestId("acesso-suspenso")).toHaveTextContent(/Bloqueio Total/);
    expect(campo()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("o administrador grava; com o bloqueio mantido, a tela diz que continua", async () => {
    api.getPlatformOperationsStatus.mockResolvedValue({ block_mode: "full_lockout" });
    render(<AcessoSuspenso />);
    expect(screen.getByRole("button", { name: "Gravar chave" })).toBeDisabled();
    await userEvent.type(campo()!, "chave-nova-1234");
    await userEvent.click(screen.getByRole("button", { name: "Gravar chave" }));
    expect(api.updateCmsaasCredential).toHaveBeenCalledWith("chave-nova-1234");
    expect(campo()).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Enviar sinal de vida agora" }));
    expect(screen.getByRole("status")).toHaveTextContent(/O bloqueio continua/);
    expect(screen.queryByRole("button", { name: "Recarregar" })).toBeNull();
  });

  it("com a licença nova liberando, oferece recarregar", async () => {
    api.getPlatformOperationsStatus.mockResolvedValue({ block_mode: null });
    render(<AcessoSuspenso />);
    await userEvent.click(screen.getByRole("button", { name: "Enviar sinal de vida agora" }));
    expect(await screen.findByRole("button", { name: "Recarregar" })).toBeInTheDocument();
  });

  it("falha ao gravar aparece na tela", async () => {
    api.updateCmsaasCredential.mockRejectedValue(new Error("recusado pelo servidor"));
    render(<AcessoSuspenso />);
    await userEvent.type(campo()!, "chave-nova-1234");
    await userEvent.click(screen.getByRole("button", { name: "Gravar chave" }));
    expect(await screen.findByText("recusado pelo servidor")).toBeInTheDocument();
  });
});
