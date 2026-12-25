import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../shared/ComEscrita.js", () => ({
  ComEscrita: ({ children }: { children: unknown }) => <>{children}</>,
}));

const { CancelamentoDaDemanda } = await import("./PresalesPanel.js");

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
