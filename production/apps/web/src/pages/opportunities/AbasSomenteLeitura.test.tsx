import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../shared/ComEscrita.js", () => ({
  ComEscrita: ({ children }: { children: unknown }) => <>{children}</>,
}));
vi.mock("../../shared/permissao.js", async (original) => ({
  ...(await original<typeof import("../../shared/permissao.js")>()),
  usePodeEscrever: () => true,
}));
vi.mock("../../api/opportunity-messaging.js", () => ({
  getOpportunityMessages: () => Promise.resolve(null),
  sendOpportunityMessage: vi.fn(),
  downloadOpportunityMessageAttachment: vi.fn(),
}));

const { CartaoDaDemanda } = await import("./PresalesPanel.js");
const { OpportunityMessagingPanel } = await import("./OpportunityMessagingPanel.js");

const demanda = {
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
  projeto: null,
  cancelamentos: [{ id: "c1", status: "pendente", justification: "motivo", viewerCanDecide: true }],
  documentos: [
    { id: "a1", filename: "edital.pdf", sizeBytes: 10, uploadStatus: "falhou", uploadError: null },
  ],
} as never;

describe("sem integração com o CMPCP, o que já foi enviado fica só para leitura", () => {
  it("o cartão da demanda não oferece ação nenhuma", () => {
    render(
      <CartaoDaDemanda demanda={demanda} medias={null} onMudou={() => undefined} somenteLeitura />,
    );
    expect(screen.getByText("edital.pdf")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("a conversa não tem como enviar, e a tela diz por quê", async () => {
    render(<OpportunityMessagingPanel opportunityId="opp-1" somenteLeitura />);
    expect(await screen.findByText(/só para leitura/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enviar" })).not.toBeInTheDocument();
  });
});
