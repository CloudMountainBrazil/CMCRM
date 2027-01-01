import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const reenviar = vi.fn(() => Promise.resolve({ ok: true }));
vi.mock("../../api/presales.js", async (original) => ({
  ...(await original<typeof import("../../api/presales.js")>()),
  retryPresalesEnvio: reenviar,
}));
vi.mock("../../shared/ComEscrita.js", () => ({
  ComEscrita: ({ children }: { children: unknown }) => <>{children}</>,
}));
vi.mock("../../shared/permissao.js", async (original) => ({
  ...(await original<typeof import("../../shared/permissao.js")>()),
  usePodeEscrever: () => true,
}));

const { CartaoDaDemanda, cabePedirCancelamento } = await import("./PresalesPanel.js");

const envio = (id: string, tipo: string, oQue: string, extra: object = {}) => ({
  id,
  tipo,
  oQue,
  parado: true,
  demandId: "d1",
  opportunityId: "o1",
  oportunidade: "Prova",
  desde: "2027-01-01T10:00:00Z",
  motivo: "O CMPCP recusou o pedido (código 422).",
  proximaTentativa: null,
  podeEnviarDeNovo: true,
  ...extra,
});

const demanda = (envios: object[], cancelamentoNaFila = false) =>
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
    envios,
    cancelamentoNaFila,
    eventos: [],
    projeto: null,
    documentos: [],
    cancelamentos: [],
  }) as never;

const cartao = (d: never) =>
  render(<CartaoDaDemanda demanda={d} medias={null} onMudou={() => undefined} />);

describe("LOTE18: o cartão mostra o que não chegou e manda de novo", () => {
  it("atualização parada: motivo em português e um clique", async () => {
    cartao(demanda([envio("e1", "atualizacao", "Atualização da oportunidade")]));
    expect(screen.getByText("Atualização da oportunidade")).toBeInTheDocument();
    expect(screen.getByText(/recusou o pedido/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Enviar de novo" }));
    await waitFor(() => expect(reenviar).toHaveBeenCalledWith("e1"));
  });

  it("arquivo só sai depois de confirmar", async () => {
    reenviar.mockClear();
    cartao(demanda([envio("e2", "arquivo", "Arquivo edital.pdf")]));
    fireEvent.click(screen.getByRole("button", { name: "Enviar de novo" }));
    expect(reenviar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar o envio" }));
    await waitFor(() => expect(reenviar).toHaveBeenCalledWith("e2"));
  });

  it("o que espera o anterior não tem botão", () => {
    cartao(
      demanda([envio("e3", "mensagem", "Mensagem", { parado: false, podeEnviarDeNovo: false })]),
    );
    expect(screen.queryByRole("button", { name: "Enviar de novo" })).toBeNull();
  });

  it("Cancelar demanda some quando já há cancelamento esperando", () => {
    expect(cabePedirCancelamento(demanda([]))).toBe(true);
    expect(cabePedirCancelamento(demanda([], true))).toBe(false);
  });
});
