import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiberacaoDialog } from "./LiberacaoDialog.js";

const api = vi.hoisted(() => ({
  getGrantStatus: vi.fn(),
  createGrant: vi.fn(),
  approveGrant: vi.fn(),
}));
vi.mock("../../api/contingency.js", () => api);

const abrir = () =>
  render(<LiberacaoDialog userId="u1" nome="Pessoa" alvoAdmin onFechar={() => undefined} />);

describe("liberação temporária", () => {
  beforeEach(() => vi.resetAllMocks());

  it("com o CMIaM no ar, diz que não há o que liberar", async () => {
    api.getGrantStatus.mockResolvedValue({ open: false, pending: [] });
    abrir();
    expect(await screen.findByText(/Só há liberação temporária/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Liberar" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Fechar" }).at(-1)).toHaveTextContent("Fechar");
  });

  it("com pedido pendente, aprova e mostra o código uma vez", async () => {
    api.getGrantStatus.mockResolvedValue({
      open: true,
      pending: [{ id: "g1", localUserId: "u1", grantedByUserId: "u2", expiresAt: "2027-01-01" }],
    });
    api.approveGrant.mockResolvedValue({
      grant_code: "LIB-AAAA-BBBB-CCCC-DDDD",
      expires_at: "2027-01-01T10:00:00Z",
    });
    abrir();
    await userEvent.click(await screen.findByRole("button", { name: "Aprovar" }));
    expect(await screen.findByText("LIB-AAAA-BBBB-CCCC-DDDD")).toBeInTheDocument();
    expect(api.approveGrant).toHaveBeenCalledWith("g1");
  });

  it("quem pediu vê o Aprovar travado, com o motivo", async () => {
    api.getGrantStatus.mockResolvedValue({
      open: true,
      pending: [
        {
          id: "g1",
          localUserId: "u1",
          grantedByUserId: "eu",
          viewerCanApprove: false,
          expiresAt: "2027-01-01",
        },
      ],
    });
    abrir();
    expect(await screen.findByText(/precisa de outro administrador/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aprovar" })).toBeDisabled();
  });
});
