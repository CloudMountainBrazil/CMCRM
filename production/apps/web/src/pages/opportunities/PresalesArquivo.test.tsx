import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../shared/ComEscrita.js", () => ({
  ComEscrita: ({ children }: { children: unknown }) => <>{children}</>,
}));
const reenviar = vi.fn(async () => ({ ok: true }));
vi.mock("../../api/presales.js", async (original) => ({
  ...(await original<typeof import("../../api/presales.js")>()),
  retryPresalesDemand: reenviar,
}));

const { CartaoDaDemanda } = await import("./PresalesPanel.js");

const abrir = (uploadStatus: string, uploadError: string | null) =>
  render(
    <CartaoDaDemanda
      demanda={
        {
          id: "d1",
          demandRef: "DEM-1",
          sequence: 1,
          deliveryStatus: "entregue",
          deliveryError: null,
          remoteStatus: null,
          sheet: { title: "Prova" },
          sentAt: "2026-12-25T10:00:00Z",
          remotePendingUpdates: 0,
          eventos: [],
          cancelamentos: [],
          projeto: null,
          documentos: [
            {
              id: "a1",
              filename: "edital.pdf",
              sizeBytes: 10,
              sha256: "a".repeat(64),
              uploadStatus,
              uploadError,
            },
          ],
        } as never
      }
      medias={null}
      onMudou={() => undefined}
    />,
  );

describe("'Entregue' só com todos os arquivos no CMPCP", () => {
  it("arquivo que falhou: acusa, mostra o motivo e reenvia pela tela", () => {
    abrir("falhou", "O arquivo não chegou ao CMPCP.");
    expect(screen.getByText("Falta arquivo")).toBeInTheDocument();
    expect(screen.queryByText("Entregue")).not.toBeInTheDocument();
    expect(screen.getByText(/não chegou ao CMPCP/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reenviar arquivo" }));
    expect(reenviar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar reenvio" }));
    expect(reenviar).toHaveBeenCalledWith("d1");
  });

  it("arquivo ainda subindo não é 'Entregue'", () => {
    abrir("pendente", null);
    expect(screen.getByText("Enviando arquivos")).toBeInTheDocument();
  });

  it("com o arquivo lá, é 'Entregue'", () => {
    abrir("enviado", null);
    expect(screen.getByText("Entregue")).toBeInTheDocument();
  });
});

/** PAR-B D2: o projeto de uma demanda cancelada não pode seguir como "Rascunho". */
describe("projeto de demanda cancelada", () => {
  const cartao = (remoteStatus: string | null) =>
    render(
      <CartaoDaDemanda
        demanda={
          {
            id: "d2",
            demandRef: "DEM-2",
            sequence: 1,
            deliveryStatus: "entregue",
            deliveryError: null,
            remoteStatus,
            sheet: { title: "Prova" },
            sentAt: "2026-12-25T10:00:00Z",
            remotePendingUpdates: 0,
            eventos: [],
            cancelamentos: [],
            documentos: [],
            projeto: {
              status: "draft",
              ownerName: null,
              scopeSummary: null,
              technicalRisks: [],
              poc: null,
              workingValue: null,
              link: null,
            },
          } as never
        }
        medias={null}
        onMudou={() => undefined}
      />,
    );

  it("cancelada: diz que a demanda foi cancelada, não o status antigo do projeto", () => {
    cartao("cancelled");
    expect(screen.getByTestId("presales-projeto-cancelado")).toHaveTextContent("Demanda cancelada");
    expect(screen.queryByText("Rascunho")).not.toBeInTheDocument();
  });

  it("em andamento: segue o status do projeto", () => {
    cartao("in_progress");
    expect(screen.queryByTestId("presales-projeto-cancelado")).not.toBeInTheDocument();
    expect(screen.getByText("Rascunho")).toBeInTheDocument();
  });
});
