import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../shared/ComEscrita.js", () => ({
  ComEscrita: ({ children }: { children: unknown }) => <>{children}</>,
}));

const { CancelamentoDaDemanda, cabePedirCancelamento } = await import("./PresalesPanel.js");

const pedido = {
  id: "c1",
  status: "pendente",
  approverName: "Ana Gestora",
  approverKind: "team_manager",
  requestedByName: "Vendedor",
  justification: "cliente desistiu da compra",
};

const abrir = (viewerCanDecide: boolean) =>
  render(
    <CancelamentoDaDemanda
      demanda={{ id: "d1", remotePendingUpdates: 0, cancelamentos: [] } as never}
      pendente={{ ...pedido, viewerCanDecide } as never}
      pedindo={false}
      ocupado={false}
      onFechar={() => undefined}
      agir={async () => undefined}
    />,
  );

describe("cancelamento: só quem o servidor deixa decide", () => {
  it("quem não é o líder nomeado vê os botões travados e o nome de quem decide", () => {
    abrir(false);
    expect(screen.getByText(/Só Ana Gestora ou um administrador/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aprovar cancelamento" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Recusar" })).toBeDisabled();
  });

  it("o líder decide", () => {
    abrir(true);
    expect(screen.getByRole("button", { name: "Aprovar cancelamento" })).toBeEnabled();
  });
});

describe("LOTE16: 'Cancelar demanda' não volta depois de aprovado", () => {
  const com = (...cancelamentos: { status: string; sendError?: string | null }[]) =>
    cabePedirCancelamento({
      deliveryStatus: "entregue",
      remoteStatus: "assigned",
      cancelamentos,
    } as never);

  it("some com pedido aberto ou aprovado", () => {
    expect(com()).toBe(true);
    expect(com({ status: "pendente" })).toBe(false);
    expect(com({ status: "aprovado", sendError: null })).toBe(false);
  });

  it("volta quando o pedido foi recusado ou o envio falhou", () => {
    expect(com({ status: "recusado" })).toBe(true);
    expect(com({ status: "aprovado", sendError: "o CMPCP não respondeu" })).toBe(true);
  });
});
