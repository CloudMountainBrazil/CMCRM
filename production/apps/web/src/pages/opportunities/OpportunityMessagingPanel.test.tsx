import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  OpportunityMessageDto,
  OpportunityMessageThreadDto,
} from "../../api/opportunity-messaging.js";

const {
  getOpportunityMessagesMock,
  sendOpportunityMessageMock,
  downloadOpportunityMessageAttachmentMock,
} = vi.hoisted(() => ({
  getOpportunityMessagesMock: vi.fn(),
  sendOpportunityMessageMock: vi.fn(),
  downloadOpportunityMessageAttachmentMock: vi.fn(),
}));

vi.mock("../../api/opportunity-messaging.js", () => ({
  getOpportunityMessages: getOpportunityMessagesMock,
  sendOpportunityMessage: sendOpportunityMessageMock,
  downloadOpportunityMessageAttachment: downloadOpportunityMessageAttachmentMock,
}));

const { OpportunityMessagingPanel } = await import("./OpportunityMessagingPanel.js");

function buildMessage(overrides: Partial<OpportunityMessageDto> = {}): OpportunityMessageDto {
  return {
    id: "msg-1",
    threadId: "thread-1",
    opportunityId: "opp-1",
    senderSide: "comercial",
    senderUserId: "user-1",
    senderDisplayName: "Ana Vendas",
    body: "Podemos avançar com a proposta?",
    createdAt: "2026-08-15T12:00:00.000Z",
    attachments: [],
    ...overrides,
  };
}

function buildThread(
  overrides: Partial<OpportunityMessageThreadDto> = {},
): OpportunityMessageThreadDto {
  return {
    id: "thread-1",
    opportunityId: "opp-1",
    lastMessageAt: "2026-08-15T12:00:00.000Z",
    lastMessagePreview: "Podemos avançar com a proposta?",
    awaitingComercialResponse: false,
    messages: [buildMessage()],
    ...overrides,
  };
}

/**
 * F5 (mensageria interna Comercial↔PreSales) — mesmo padrão/ferramentas de
 * `CommunicationsQueueView.test.tsx` (mock hoisted do módulo de API, render real do
 * componente). Não mocka `useOpportunityMessagingLiveUpdates`/o canal SSE: `getActiveUser()`
 * resolve `null` neste ambiente (sem sessão em `sessionStorage`), então
 * `useOpportunityMessagingLiveUpdates` retorna cedo, sem `fetch` real — mesmo comportamento já
 * usado (sem mock explícito) por `OpportunityDetailPage.test.tsx` ao renderizar `PresalesPanel`.
 */
describe("OpportunityMessagingPanel", () => {
  beforeEach(() => {
    getOpportunityMessagesMock.mockReset().mockResolvedValue(buildThread());
    sendOpportunityMessageMock.mockReset().mockResolvedValue(buildMessage());
    downloadOpportunityMessageAttachmentMock.mockReset();
  });

  it("renderiza mensagens existentes do comercial e do pré-vendas, visualmente distintas", async () => {
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({
        messages: [
          buildMessage({
            id: "msg-1",
            senderSide: "comercial",
            senderDisplayName: "Ana Vendas",
            body: "Oi",
          }),
          buildMessage({
            id: "msg-2",
            senderSide: "presales",
            senderDisplayName: "Bruno PreSales",
            body: "Olá, recebido",
          }),
        ],
      }),
    );
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);

    await waitFor(() =>
      expect(screen.getAllByTestId("opportunity-message-bubble")).toHaveLength(2),
    );
    const bubbles = screen.getAllByTestId("opportunity-message-bubble");
    const comercial = bubbles[0];
    const presales = bubbles[1];
    expect(comercial).toHaveTextContent("Ana Vendas");
    expect(presales).toHaveTextContent("Bruno PreSales");
    expect(comercial?.className).toContain("self-end");
    expect(presales?.className).toContain("self-start");
  });

  it("mostra anexo com rótulo de scan", async () => {
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({
        messages: [
          buildMessage({
            attachments: [
              {
                id: "att-1",
                messageId: "msg-1",
                fileName: "proposta.pdf",
                declaredMimeType: "application/pdf",
                detectedMimeType: "application/pdf",
                sizeBytes: 2048,
                status: "limpo",
                scanVerdict: "OK",
                errorMessage: null,
                createdAt: "2026-08-15T12:00:00.000Z",
              },
            ],
          }),
        ],
      }),
    );
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);

    await waitFor(() => expect(screen.getByText(/proposta\.pdf/)).toBeInTheDocument());
    expect(screen.getByText(/verificado/)).toBeInTheDocument();
  });

  it("envia mensagem de texto e a lista atualiza", async () => {
    const user = userEvent.setup();
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);
    await waitFor(() =>
      expect(screen.getByTestId("opportunity-message-bubble")).toBeInTheDocument(),
    );

    sendOpportunityMessageMock.mockResolvedValue(
      buildMessage({ id: "msg-2", body: "Combinado, te retorno amanhã." }),
    );
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({
        messages: [
          buildMessage(),
          buildMessage({ id: "msg-2", body: "Combinado, te retorno amanhã." }),
        ],
      }),
    );

    const textarea = screen.getByPlaceholderText("Escreva uma mensagem para o Pré-vendas…");
    await user.type(textarea, "Combinado, te retorno amanhã.");
    await user.click(screen.getByRole("button", { name: "Enviar" }));

    await waitFor(() =>
      expect(sendOpportunityMessageMock).toHaveBeenCalledWith("opp-1", {
        body: "Combinado, te retorno amanhã.",
        file: undefined,
      }),
    );
    await waitFor(() => expect(textarea).toHaveValue(""));
    await waitFor(() =>
      expect(screen.getAllByTestId("opportunity-message-bubble")).toHaveLength(2),
    );
  });

  it("estado vazio quando não há thread ainda", async () => {
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({ id: null, lastMessageAt: null, lastMessagePreview: null, messages: [] }),
    );
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);

    await waitFor(() => expect(screen.getByText("Nenhuma mensagem ainda")).toBeInTheDocument());
  });
});
