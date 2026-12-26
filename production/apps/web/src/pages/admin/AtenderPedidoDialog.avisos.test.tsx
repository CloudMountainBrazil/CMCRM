// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AtenderPedidoDialog } from "./AtenderPedidoDialog.js";

const AVISO = "Conversas gravadas com esse valor que não entram no arquivo: 3";

vi.mock("../../api/privacy.js", () => ({
  prepararArquivoDoTitular: vi.fn(async () => ({
    nome: "acesso.html",
    tipo: "text/html",
    conteudo: "<p>x</p>",
    sha256: "0",
    secoes: [],
    avisos: [AVISO],
  })),
  registrarEntrega: vi.fn(),
}));

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
afterEach(cleanup);

describe("arquivo do titular", () => {
  it("mostra a quem atende quantas conversas ficaram de fora", async () => {
    render(
      <AtenderPedidoDialog
        pedido={
          {
            id: "p1",
            kind: "acesso",
            subjectLabel: "Maria",
            createdAt: "2026-12-20T12:00:00Z",
          } as never
        }
        onFechar={() => {}}
        onConcluido={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "1. Preparar o arquivo" }));
    const lista = await screen.findByRole("list", { name: "O que ficou de fora" });
    expect(within(lista).getByText(AVISO)).toBeTruthy();
  });
});
