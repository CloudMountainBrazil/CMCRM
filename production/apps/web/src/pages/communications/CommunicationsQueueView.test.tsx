import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CommunicationDto, CommunicationMessageDto } from "../../api/communications.js";

const {
  listCommunicationsMock,
  listCommunicationMessagesMock,
  sendCommunicationMessageMock,
  claimCommunicationMock,
} = vi.hoisted(() => ({
  listCommunicationsMock: vi.fn(),
  listCommunicationMessagesMock: vi.fn(),
  sendCommunicationMessageMock: vi.fn(),
  claimCommunicationMock: vi.fn(),
}));

vi.mock("../../api/communications.js", () => ({
  listCommunications: listCommunicationsMock,
  listCommunicationMessages: listCommunicationMessagesMock,
  sendCommunicationMessage: sendCommunicationMessageMock,
  claimCommunication: claimCommunicationMock,
}));

const { CommunicationsQueueView } = await import("./CommunicationsQueueView.js");

function buildThread(overrides: Partial<CommunicationDto> = {}): CommunicationDto {
  return {
    id: "comm-1",
    channel: "whatsapp",
    contactPhone: "+5511999999999",
    contactEmail: "",
    contactName: "Carlos Comprador",
    subject: null,
    status: "aguardando_humano",
    companyId: null,
    companyName: null,
    opportunityId: null,
    opportunityName: null,
    personId: null,
    personName: null,
    assigneeUserId: null,
    assigneeUserName: null,
    createdByUserId: null,
    lastMessageAt: "2026-08-15T12:00:00.000Z",
    lastMessagePreview: "Podemos fechar essa semana?",
    lastMessageDirection: "inbound",
    messageCount: 1,
    hasAttachments: false,
    createdAt: "2026-08-14T12:00:00.000Z",
    updatedAt: "2026-08-15T12:00:00.000Z",
    ...overrides,
  };
}

function buildMessage(overrides: Partial<CommunicationMessageDto> = {}): CommunicationMessageDto {
  return {
    id: "msg-1",
    direction: "inbound",
    kind: "text",
    body: "Podemos fechar essa semana?",
    bodyHtml: null,
    waMessageId: null,
    deliveryStatus: null,
    authorUserId: null,
    authorName: null,
    fromAddress: null,
    fromName: null,
    toAddresses: null,
    ccAddresses: null,
    bccAddresses: null,
    subject: null,
    sentAt: "2026-08-15T12:00:00.000Z",
    attachments: [],
    ...overrides,
  };
}

const defaultProps = {
  pageTitle: "WhatsApp",
  emptyTitle: "Nenhuma conversa",
  emptyDescription: "As conversas de WhatsApp aparecem aqui.",
};

/**
 * Fase 2.5 (doc 18 §2.5 item 1): baseline de `CommunicationsQueueView` (cc45) ANTES de
 * decompor em subcomponentes — cobre seleção automática da 1ª thread, troca de thread,
 * assumir conversa, envio de resposta/nota interna e o filtro por canal. Roda de novo, sem
 * alterar nenhuma asserção, depois da decomposição.
 */
describe("CommunicationsQueueView", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/app/communications");
    listCommunicationsMock.mockReset().mockResolvedValue([buildThread()]);
    listCommunicationMessagesMock.mockReset().mockResolvedValue([buildMessage()]);
    sendCommunicationMessageMock.mockReset().mockResolvedValue(undefined);
    claimCommunicationMock.mockReset().mockResolvedValue(undefined);
  });

  it("carrega a fila, seleciona a 1ª thread automaticamente e mostra a mensagem", async () => {
    render(<CommunicationsQueueView {...defaultProps} />);

    await waitFor(() => expect(screen.getAllByText("Carlos Comprador").length).toBeGreaterThan(0));
    await waitFor(() =>
      expect(screen.getByTestId("message-bubble")).toHaveTextContent("Podemos fechar essa semana?"),
    );
  });

  it("nenhuma conversa mostra o estado vazio com título/descrição das props", async () => {
    listCommunicationsMock.mockReset().mockResolvedValue([]);
    render(<CommunicationsQueueView {...defaultProps} />);

    await waitFor(() => expect(screen.getByText("Nenhuma conversa")).toBeInTheDocument());
    expect(screen.getByText("As conversas de WhatsApp aparecem aqui.")).toBeInTheDocument();
  });

  it("trocar de thread busca as mensagens da nova thread selecionada", async () => {
    const user = userEvent.setup();
    listCommunicationsMock
      .mockReset()
      .mockResolvedValue([
        buildThread({ id: "comm-1", contactName: "Carlos Comprador" }),
        buildThread({ id: "comm-2", contactName: "Beatriz Cliente" }),
      ]);
    render(<CommunicationsQueueView {...defaultProps} />);
    await waitFor(() => expect(screen.getByText("Beatriz Cliente")).toBeInTheDocument());

    listCommunicationMessagesMock
      .mockReset()
      .mockResolvedValue([buildMessage({ id: "msg-2", body: "Olá, tudo bem?" })]);
    await user.click(screen.getByText("Beatriz Cliente"));

    await waitFor(() => expect(listCommunicationMessagesMock).toHaveBeenCalledWith("comm-2"));
    await waitFor(() =>
      expect(screen.getByTestId("message-bubble")).toHaveTextContent("Olá, tudo bem?"),
    );
  });

  it("assumir conversa chama claimCommunication quando não há responsável", async () => {
    const user = userEvent.setup();
    render(<CommunicationsQueueView {...defaultProps} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Assumir" })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Assumir" }));

    await waitFor(() => expect(claimCommunicationMock).toHaveBeenCalledWith("comm-1"));
    await waitFor(() => expect(screen.getByText("Conversa assumida.")).toBeInTheDocument());
  });

  it("assumir não aparece quando a conversa já tem responsável", async () => {
    listCommunicationsMock
      .mockReset()
      .mockResolvedValue([
        buildThread({ assigneeUserId: "user-1", assigneeUserName: "Ana Vendas" }),
      ]);
    render(<CommunicationsQueueView {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("message-bubble")).toBeInTheDocument());

    expect(screen.queryByRole("button", { name: "Assumir" })).not.toBeInTheDocument();
  });

  it("enviar resposta chama sendCommunicationMessage com kind text e limpa o rascunho", async () => {
    const user = userEvent.setup();
    render(<CommunicationsQueueView {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("message-bubble")).toBeInTheDocument());

    const textarea = screen.getByPlaceholderText("Escreva uma resposta…");
    await user.type(textarea, "Combinado, te mando a proposta.");
    await user.click(screen.getByRole("button", { name: "Enviar" }));

    await waitFor(() =>
      expect(sendCommunicationMessageMock).toHaveBeenCalledWith(
        "comm-1",
        {
          body: "Combinado, te mando a proposta.",
          kind: "text",
        },
        expect.any(String),
      ),
    );
    await waitFor(() => expect(textarea).toHaveValue(""));
    await waitFor(() => expect(screen.getByText("Mensagem enviada.")).toBeInTheDocument());
  });

  it("nota interna envia com kind note", async () => {
    const user = userEvent.setup();
    render(<CommunicationsQueueView {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("message-bubble")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Nota interna" }));
    await user.type(
      screen.getByPlaceholderText("Escreva uma nota interna…"),
      "Cliente pediu desconto.",
    );
    await user.click(screen.getByRole("button", { name: "Adicionar nota" }));

    await waitFor(() =>
      expect(sendCommunicationMessageMock).toHaveBeenCalledWith(
        "comm-1",
        {
          body: "Cliente pediu desconto.",
          kind: "note",
        },
        expect.any(String),
      ),
    );
    await waitFor(() => expect(screen.getByText("Nota interna adicionada.")).toBeInTheDocument());
  });

  it("channelFilter mostra só as conversas do canal indicado", async () => {
    listCommunicationsMock
      .mockReset()
      .mockResolvedValue([
        buildThread({ id: "comm-1", channel: "whatsapp", contactName: "Carlos Comprador" }),
        buildThread({ id: "comm-2", channel: "email", contactName: "Beatriz Cliente" }),
      ]);
    render(<CommunicationsQueueView {...defaultProps} channelFilter="whatsapp" />);

    await waitFor(() => expect(screen.getAllByText("Carlos Comprador").length).toBeGreaterThan(0));
    expect(screen.queryByText("Beatriz Cliente")).not.toBeInTheDocument();
  });

  it("?communicationId= na URL seleciona a thread certa em vez da 1ª da fila", async () => {
    window.history.replaceState({}, "", "/app/communications?communicationId=comm-2");
    listCommunicationsMock
      .mockReset()
      .mockResolvedValue([
        buildThread({ id: "comm-1", contactName: "Carlos Comprador" }),
        buildThread({ id: "comm-2", contactName: "Beatriz Cliente" }),
      ]);
    listCommunicationMessagesMock
      .mockReset()
      .mockResolvedValue([buildMessage({ id: "msg-2", body: "Mensagem da Beatriz." })]);
    render(<CommunicationsQueueView {...defaultProps} />);

    await waitFor(() => expect(listCommunicationMessagesMock).toHaveBeenCalledWith("comm-2"));
    await waitFor(() =>
      expect(screen.getByTestId("message-bubble")).toHaveTextContent("Mensagem da Beatriz."),
    );
  });
});
