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
  retryOpportunityMessageMock,
  markOpportunityMessagesReadMock,
} = vi.hoisted(() => ({
  getOpportunityMessagesMock: vi.fn(),
  sendOpportunityMessageMock: vi.fn(),
  downloadOpportunityMessageAttachmentMock: vi.fn(),
  retryOpportunityMessageMock: vi.fn(),
  markOpportunityMessagesReadMock: vi.fn(),
}));

vi.mock("../../api/opportunity-messaging.js", () => ({
  getOpportunityMessages: getOpportunityMessagesMock,
  sendOpportunityMessage: sendOpportunityMessageMock,
  downloadOpportunityMessageAttachment: downloadOpportunityMessageAttachmentMock,
  retryOpportunityMessage: retryOpportunityMessageMock,
  markOpportunityMessagesRead: markOpportunityMessagesReadMock,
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
    demandId: "dem-a",
    demandRef: "REF-A",
    demandSequence: 1,
    deliveryStatus: "entregue",
    deliveryError: null,
    readAt: null,
    attachments: [],
    ...overrides,
  };
}

const DEMANDA_A = { id: "dem-a", demandRef: "REF-A", sequence: 1, titulo: "Projeto A" };
const DEMANDA_B = { id: "dem-b", demandRef: "REF-B", sequence: 2, titulo: "Projeto B" };

function buildThread(
  overrides: Partial<OpportunityMessageThreadDto> = {},
): OpportunityMessageThreadDto {
  return {
    id: "thread-1",
    opportunityId: "opp-1",
    lastMessageAt: "2026-08-15T12:00:00.000Z",
    lastMessagePreview: "Podemos avançar com a proposta?",
    awaitingComercialResponse: false,
    envio: { disponivel: true, motivo: null, demandas: [DEMANDA_A] },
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
    retryOpportunityMessageMock.mockReset().mockResolvedValue(buildMessage());
    markOpportunityMessagesReadMock.mockReset().mockResolvedValue({ lidas: 1 });
  });

  it("renderiza mensagens existentes do comercial e do CMPCP, visualmente distintas", async () => {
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

    const textarea = screen.getByPlaceholderText("Escreva uma mensagem para o CMPCP…");
    await user.type(textarea, "Combinado, te retorno amanhã.");
    await user.click(screen.getByRole("button", { name: "Enviar" }));

    await waitFor(() =>
      expect(sendOpportunityMessageMock).toHaveBeenCalledWith("opp-1", {
        body: "Combinado, te retorno amanhã.",
        demandId: "dem-a",
        messageId: expect.any(String),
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

  it("com duas demandas nada vem escolhido: a pessoa escolhe antes de enviar", async () => {
    const user = userEvent.setup();
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({
        envio: { disponivel: true, motivo: null, demandas: [DEMANDA_A, DEMANDA_B] },
      }),
    );
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);
    const escolha = await screen.findByRole("combobox", { name: "Demanda desta mensagem" });
    expect(escolha).toHaveValue("");
    await user.type(screen.getByRole("textbox"), "Dúvida");
    expect(screen.getByRole("button", { name: "Enviar" })).toBeDisabled();
    await user.selectOptions(escolha, "dem-b");
    await user.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() =>
      expect(sendOpportunityMessageMock).toHaveBeenCalledWith(
        "opp-1",
        expect.objectContaining({ demandId: "dem-b", body: "Dúvida" }),
      ),
    );
  });

  it("repetir depois de falha usa o mesmo identificador", async () => {
    const user = userEvent.setup();
    sendOpportunityMessageMock.mockRejectedValueOnce(new Error("sem resposta"));
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);
    await user.type(await screen.findByRole("textbox"), "Dúvida");
    await user.click(screen.getByRole("button", { name: "Enviar" }));
    await screen.findByText(/Envio sem confirmação/);
    await user.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(sendOpportunityMessageMock).toHaveBeenCalledTimes(2));
    const [primeira, segunda] = sendOpportunityMessageMock.mock.calls;
    expect(segunda![1].messageId).toBe(primeira![1].messageId);
  });

  it("pendente, entregue, lida, falhou e registro antigo são estados diferentes", async () => {
    const user = userEvent.setup();
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({
        messages: [
          buildMessage({ id: "p", deliveryStatus: "pendente" }),
          buildMessage({ id: "e" }),
          buildMessage({ id: "l", readAt: "2026-08-15T13:00:00.000Z" }),
          buildMessage({ id: "f", deliveryStatus: "falhou", deliveryError: "Demanda encerrada." }),
          buildMessage({
            id: "n",
            deliveryStatus: "nao_enviada",
            demandId: null,
            demandRef: null,
            demandSequence: null,
          }),
        ],
      }),
    );
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);
    await screen.findByText(/Pendente: ainda não chegou/);
    expect(screen.getByText(/Entregue ao CMPCP/)).toBeInTheDocument();
    expect(screen.getByText(/Lida no CMPCP em/)).toBeInTheDocument();
    expect(screen.getByText(/Falhou: não chegou/)).toBeInTheDocument();
    expect(screen.getByText("Demanda encerrada.")).toBeInTheDocument();
    expect(screen.getByText(/Não enviada ao CMPCP/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(retryOpportunityMessageMock).toHaveBeenCalledWith("opp-1", "f");
  });

  it("sem como enviar: mostra o motivo e nenhum campo", async () => {
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({
        envio: { disponivel: false, motivo: "A ligação não está ativa.", demandas: [] },
      }),
    );
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);
    await screen.findByText(/A ligação não está ativa\./);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("abrir a conversa com resposta não lida avisa a leitura", async () => {
    getOpportunityMessagesMock.mockResolvedValue(
      buildThread({ messages: [buildMessage({ senderSide: "presales", deliveryStatus: null })] }),
    );
    render(<OpportunityMessagingPanel opportunityId="opp-1" />);
    await waitFor(() => expect(markOpportunityMessagesReadMock).toHaveBeenCalledWith("opp-1"));
  });
});
