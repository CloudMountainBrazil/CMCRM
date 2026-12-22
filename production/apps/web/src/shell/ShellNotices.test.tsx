import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import {
  definirModoDeBloqueio,
  sinalizarBloqueioDeLicenca,
  sinalizarLicencaVerificada,
} from "../shared/licenca.js";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../api/platform-operations.js", () => ({
  getShellNotices: vi.fn().mockResolvedValue([]),
  getPlatformOperationsStatus: vi.fn().mockResolvedValue(null),
}));

const { ShellNotices } = await import("./ShellNotices.js");

afterEach(() => {
  definirModoDeBloqueio(null);
  sinalizarLicencaVerificada();
});

/** CRM-F (acréscimo): o 503 de licença tem aviso próprio, distinto de somente leitura/bloqueio total. */
describe("ShellNotices — licença", () => {
  it("503 LICENSE_CHECK_UNAVAILABLE mostra o aviso próprio e some quando a verificação volta", async () => {
    render(<ShellNotices />);
    expect(screen.queryByTestId("faixa-licenca-nao-verificada")).toBeNull();
    act(() => sinalizarBloqueioDeLicenca(503, { code: "LICENSE_CHECK_UNAVAILABLE" }));
    const faixa = await screen.findByTestId("faixa-licenca-nao-verificada");
    expect(faixa).toHaveTextContent(/Não foi possível verificar a licença/);
    expect(faixa).toHaveTextContent(/Tentar de novo/);
    expect(screen.queryByTestId("faixa-bloqueio-licenca")).toBeNull();
    act(() => sinalizarLicencaVerificada());
    expect(screen.queryByTestId("faixa-licenca-nao-verificada")).toBeNull();
  });

  it("somente leitura e bloqueio total seguem com a faixa própria, e dizem coisas diferentes", async () => {
    render(<ShellNotices />);
    act(() => definirModoDeBloqueio("read_only"));
    expect(await screen.findByTestId("faixa-bloqueio-licenca")).toHaveTextContent(
      /Somente Leitura/,
    );
    act(() => definirModoDeBloqueio("full_lockout"));
    expect(await screen.findByTestId("faixa-bloqueio-licenca")).toHaveTextContent(/Bloqueio Total/);
  });
});
