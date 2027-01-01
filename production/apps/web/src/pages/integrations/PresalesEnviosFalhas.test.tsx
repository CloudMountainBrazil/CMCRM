/** LOTE20: a falha que atinge só a organização aparece na tela de envios e some quando volta. */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PresalesIntegrationTab } from "./PresalesIntegrationTab.js";

const falhas = vi.fn();
vi.mock("../../api/presales.js", () => ({
  getPresalesStatus: () =>
    Promise.resolve({ integrado: true, hasKey: true, presalesInstallationId: "i" }),
  verifyPresalesPair: vi.fn(),
  listPresalesEnvios: () => Promise.resolve([]),
  listPresalesFalhas: () => falhas(),
  retryPresalesEnvio: vi.fn(),
}));

beforeEach(() => {
  falhas.mockReset();
});

describe("envios: falha desta organização", () => {
  it("mostra o aviso e não diz que tudo chegou", async () => {
    falhas.mockResolvedValue([
      {
        oQue: "Os envios ao CMPCP estão parados por uma falha do sistema.",
        desde: "2027-01-01T12:00:00Z",
      },
    ]);
    render(<PresalesIntegrationTab />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/parados por uma falha do sistema/);
    expect(screen.queryByText(/Nenhum envio parado/)).toBeNull();
  });

  it("sem conseguir conferir as falhas, não diz que tudo chegou", async () => {
    falhas.mockRejectedValue(new Error("fora"));
    render(<PresalesIntegrationTab />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/o estado dos envios/);
    expect(screen.queryByText(/Nenhum envio parado/)).toBeNull();
  });

  it("sem falha, não há aviso", async () => {
    falhas.mockResolvedValue([]);
    render(<PresalesIntegrationTab />);
    expect(await screen.findByText(/Nenhum envio parado/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
