import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const reenviarCancelamento = vi.fn(() => Promise.resolve({ ok: true }));
const reenviarAtualizacoes = vi.fn(() => Promise.resolve({ ok: true }));
vi.mock("../../api/presales.js", async (original) => ({
  ...(await original<typeof import("../../api/presales.js")>()),
  retryPresalesCancellation: reenviarCancelamento,
  retryPresalesUpdates: reenviarAtualizacoes,
}));
vi.mock("../../shared/ComEscrita.js", () => ({
  ComEscrita: ({ children }: { children: unknown }) => <>{children}</>,
}));
vi.mock("../../shared/permissao.js", async (original) => ({
  ...(await original<typeof import("../../shared/permissao.js")>()),
  usePodeEscrever: () => true,
}));

const { CartaoDaDemanda } = await import("./PresalesPanel.js");

const demanda = (podeReenviar: boolean, atualizacao: string | null) =>
  ({
    id: "d1",
    demandRef: "DEM-1",
    sequence: 1,
    deliveryStatus: "entregue",
    deliveryError: null,
    remoteStatus: null,
    sheet: { title: "Prova" },
    sentAt: "2027-01-01T10:00:00Z",
    remotePendingUpdates: 0,
    atualizacaoNaoEnviada: atualizacao,
    eventos: [],
    projeto: null,
    documentos: [],
    cancelamentos: [
      {
        id: "c1",
        status: "aprovado",
        justification: "motivo do pedido",
        createdAt: "2027-01-01T10:00:00Z",
        decidedAt: "2027-01-01T10:05:00Z",
        sentAt: null,
        acknowledgedAt: null,
        outcome: null,
        sendError: podeReenviar ? "O cancelamento não chegou ao CMPCP." : null,
        podeReenviar,
      },
    ],
  }) as never;

describe("LOTE17: a tela diz que não foi e oferece enviar de novo", () => {
  it("cancelamento e atualização que não chegaram", async () => {
    render(
      <CartaoDaDemanda
        demanda={demanda(true, "A atualização não chegou ao CMPCP.")}
        medias={null}
        onMudou={() => undefined}
      />,
    );
    expect(screen.getByText(/Situação: não foi entregue ao CMPCP/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Enviar cancelamento de novo" }));
    await waitFor(() => expect(reenviarCancelamento).toHaveBeenCalledWith("c1"));
    const botao = screen.getByRole("button", { name: "Enviar atualização de novo" });
    await waitFor(() => expect(botao).toBeEnabled());
    fireEvent.click(botao);
    await waitFor(() => expect(reenviarAtualizacoes).toHaveBeenCalledWith("d1"));
  });

  it("enquanto tenta, diz a caminho e não oferece o reenvio", () => {
    render(
      <CartaoDaDemanda demanda={demanda(false, null)} medias={null} onMudou={() => undefined} />,
    );
    expect(screen.getByText(/Situação: a caminho do CMPCP/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /de novo/ })).toBeNull();
  });
});
