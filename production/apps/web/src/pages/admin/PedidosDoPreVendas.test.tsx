import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PedidosDoPreVendas, usePedidosDoPreVendas } from "./PedidosDoPreVendas.js";

const api = vi.hoisted(() => ({
  listarPedidosDoPreVendas: vi.fn().mockResolvedValue({
    requests: [
      {
        id: "0f0f0f0f-0000-4000-8000-000000000001",
        source: "presales",
        userId: "usr_1",
        erasedAt: "2026-12-30T16:00:00Z",
        receivedAt: "2026-12-30T16:01:00Z",
        opportunities: [{ id: "o1", name: "Negócio Fictício", messages: 2 }],
        messageCount: 2,
        decision: null,
        decisionReason: null,
        decidedAt: null,
        decidedByName: null,
      },
    ],
    undelivered: [],
  }),
  decidirPedidoDoPreVendas: vi.fn().mockResolvedValue({ messages: 2 }),
}));
vi.mock("../../api/privacy.js", () => api);

function Tela() {
  return <PedidosDoPreVendas estado={usePedidosDoPreVendas()} />;
}

describe("pedido de esquecimento vindo do pré-vendas", () => {
  it("mostra origem, quantas e onde, avisa do texto e só troca depois de confirmar", async () => {
    const user = userEvent.setup();
    render(<Tela />);
    expect(await screen.findByText(/Origem: CMPCP/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Negócio Fictício" })).toBeInTheDocument();
    expect(
      screen.getByText(/o nome escrito dentro do texto das mensagens pode continuar/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Trocar o nome e retirar o texto" }));
    expect(api.decidirPedidoDoPreVendas).not.toHaveBeenCalled();
    const dialogo = await screen.findByRole("dialog");
    await user.click(
      within(dialogo).getByRole("button", { name: "Trocar o nome e retirar o texto" }),
    );
    expect(api.decidirPedidoDoPreVendas).toHaveBeenCalledWith(
      "0f0f0f0f-0000-4000-8000-000000000001",
      "swap_name_remove_text",
      "",
    );
  });

  it("manter só vale com motivo escrito", async () => {
    const user = userEvent.setup();
    render(<Tela />);
    await user.click(await screen.findByRole("button", { name: "Manter, com motivo" }));
    const registrar = screen.getByRole("button", { name: "Registrar e manter" });
    expect(registrar).toBeDisabled();
    await user.type(screen.getByLabelText("Motivo para manter"), "Contrato em vigor.");
    await user.click(registrar);
    expect(api.decidirPedidoDoPreVendas).toHaveBeenLastCalledWith(
      expect.any(String),
      "keep",
      "Contrato em vigor.",
    );
  });
});
